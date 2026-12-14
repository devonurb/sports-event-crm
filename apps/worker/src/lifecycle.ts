export type StopHandler = () => Promise<void>;

export interface LifecycleLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

/**
 * Desligamento gracioso: ao primeiro SIGTERM/SIGINT executa os handlers em ordem reversa de registro
 * (último a subir, primeiro a descer). Se não terminar dentro do prazo, sai com código 1.
 */
export class Lifecycle {
  private readonly handlers: { name: string; stop: StopHandler }[] = [];
  private stopping: Promise<number> | undefined;

  constructor(
    private readonly logger: LifecycleLogger,
    private readonly timeoutMs: number,
  ) {}

  onStop(name: string, stop: StopHandler): void {
    this.handlers.push({ name, stop });
  }

  stop(reason: string): Promise<number> {
    this.stopping ??= this.runStop(reason);
    return this.stopping;
  }

  private async runStop(reason: string): Promise<number> {
    this.logger.info({ reason }, 'worker: desligando');
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<number>((resolve) => {
      timer = setTimeout(() => {
        this.logger.error({ timeoutMs: this.timeoutMs }, 'worker: prazo de desligamento excedido');
        resolve(1);
      }, this.timeoutMs);
      timer.unref();
    });
    const graceful = (async () => {
      let code = 0;
      for (const { name, stop } of [...this.handlers].reverse()) {
        try {
          await stop();
        } catch (err) {
          code = 1;
          this.logger.error({ component: name, err }, 'worker: falha ao desligar componente');
        }
      }
      return code;
    })();
    const code = await Promise.race([graceful, timeout]);
    clearTimeout(timer);
    return code;
  }
}
