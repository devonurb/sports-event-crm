// Empacota a API para a função da Vercel (S5-11). A API compila para CommonJS e os pacotes @crm/* são ESM; o Node
// local aceita require() de ESM, mas o carregador das funções da Vercel não. Aqui os @crm/* entram no arquivo e as
// demais dependências continuam externas (Prisma e argon2 têm binários nativos).
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const external = Object.keys(pkg.dependencies).filter((name) => !name.startsWith('@crm/'));

await build({
  entryPoints: [new URL('../dist/serverless.js', import.meta.url).pathname],
  outfile: new URL('../dist-serverless/serverless.cjs', import.meta.url).pathname,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  // Subpastas das dependências externas (ex.: @nestjs/core/...) também ficam de fora.
  external: [
    ...external,
    ...external.map((name) => `${name}/*`),
    '@nestjs/microservices',
    '@nestjs/websockets',
    'class-transformer',
    'class-validator',
    '@fastify/static',
  ],
  keepNames: true,
  sourcemap: true,
  logLevel: 'warning',
});
