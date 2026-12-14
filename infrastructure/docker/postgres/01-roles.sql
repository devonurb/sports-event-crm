-- Papéis de desenvolvimento local e de CI. Em produção os usuários de login e as senhas vêm do
-- secret manager (SECURITY-LGPD §12.2); este arquivo NUNCA é usado lá.
CREATE ROLE app_user NOLOGIN NOBYPASSRLS;
CREATE ROLE app_worker NOLOGIN NOBYPASSRLS;
CREATE ROLE app_public NOLOGIN NOBYPASSRLS;

-- Dono das tabelas; roda as migrações. Não é superusuário.
CREATE ROLE crm_migrator LOGIN PASSWORD 'crm_migrator_dev' CREATEDB CREATEROLE;
-- Usuários de login dos serviços, sujeitos à RLS.
CREATE ROLE crm_app LOGIN PASSWORD 'crm_app_dev' IN ROLE app_user;
CREATE ROLE crm_worker LOGIN PASSWORD 'crm_worker_dev' IN ROLE app_worker;

CREATE DATABASE crm OWNER crm_migrator;
CREATE DATABASE crm_test OWNER crm_migrator;
