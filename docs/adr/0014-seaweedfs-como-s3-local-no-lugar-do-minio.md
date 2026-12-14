# ADR-0014: SeaweedFS como S3 local no lugar do MinIO

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** docker-compose.yml

## Contexto

O roadmap previa MinIO no `docker-compose`, mas a imagem pública `minio/minio` não está mais acessível no Docker Hub.

## Decisão

Em desenvolvimento usamos SeaweedFS (Apache-2.0) com o gateway S3 na porta 8333 e credenciais de desenvolvimento em `infrastructure/docker/seaweedfs/s3.json`. Em produção o armazenamento continua sendo um serviço S3 gerenciado.

## Consequências

O código fala só a API S3, então a troca não afeta a aplicação. As credenciais de desenvolvimento são públicas por desenho, e o gitleaks as permite só nesse arquivo.
