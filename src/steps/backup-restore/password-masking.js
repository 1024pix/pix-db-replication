import { exec } from '../../shared/exec.js';

export async function createPasswordMaskingTrigger(databaseUrl) {
  await exec('psql', [
    databaseUrl,
    '--set',
    'ON_ERROR_STOP=on',
    '--command',
    `CREATE FUNCTION mask_authentication_methods_password() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        NEW."authenticationComplement" := jsonb_set(NEW."authenticationComplement", '{password}', to_jsonb(substring((NEW."authenticationComplement" -> 'password')::text, 2, 7)));
        RETURN NEW;
      END
    $$`,
    '--command',
    'CREATE TRIGGER mask_authentication_methods_password BEFORE INSERT ON "authentication-methods" FOR EACH ROW WHEN (NEW."identityProvider" = \'PIX\') EXECUTE FUNCTION mask_authentication_methods_password()',
  ]);
}

export async function dropPasswordMaskingTrigger(databaseUrl) {
  await exec('psql', [
    databaseUrl,
    '--set',
    'ON_ERROR_STOP=on',
    '--command',
    'DROP FUNCTION IF EXISTS mask_authentication_methods_password() CASCADE',
  ]);
}
