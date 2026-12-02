/* eslint n/no-process-env: "off" */
import { logger } from '../logger.js';

const extractConfigurationFromEnvironment = function() {
  loadEnvironmentVariableFromFileIfNotOnPaas();
  const extractedConfiguration = extractConfigurationFromEnvironmentVariable();
  return extractedConfiguration;
};

const loadEnvironmentVariableFromFileIfNotOnPaas = function() {
  if (process.env.NODE_ENV && (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'test')) {
    return;
  } else {
    import('dotenv/config');
  }
};

const extractConfigurationFromEnvironmentVariable = function() {
  let BACKUP_MODE;
  let NOTIFICATIONS;

  try {
    BACKUP_MODE = process.env.BACKUP_MODE ? JSON.parse(process.env.BACKUP_MODE) : {};
  } catch (e) {
    logger.error('BACKUP_MODE should be a JSON value');
    throw e;
  }
  try {
    NOTIFICATIONS = process.env.NOTIFICATIONS ? JSON.parse(process.env.NOTIFICATIONS) : [];
  } catch (e) {
    logger.error('NOTIFICATION_URLS should be a JSON value');
    throw e;
  }

  return {
    PG_CLIENT_VERSION: process.env.PG_CLIENT_VERSION || 17,
    LCMS_API_KEY: process.env.LCMS_API_KEY || '',
    LCMS_API_URL: process.env.LCMS_API_URL || '',
    LCMS_OAUTH2_PROXY_BASIC_TOKEN: process.env.LCMS_OAUTH2_PROXY_BASIC_TOKEN || '',
    SCHEDULE: process.env.SCHEDULE || '10 5 * * *',
    MAX_ATTEMPT_NB: extractInteger(process.env.MAX_ATTEMPT_NB) || 10,
    DROP_TIMEOUT_MS: extractInteger(process.env.DROP_TIMEOUT_MS) || 5 * 60 * 1000, // timeout for drop commands - 5min by default
    PG_RESTORE_JOBS: extractInteger(process.env.PG_RESTORE_JOBS) || 4,
    PG_DUMP_COMPRESS_MODE: process.env.PG_DUMP_COMPRESS_MODE,
    PAGE_CACHE_DROP_INTERVAL_MS: extractIntegerWithDefault(process.env.PAGE_CACHE_DROP_INTERVAL_MS, 10 * 1000), // 0 pour désactiver
    RESTORE_FK_CONSTRAINTS: process.env.RESTORE_FK_CONSTRAINTS || 'true',
    BACKUP_MODE,
    SOURCE_DATABASE_URL: process.env.SOURCE_DATABASE_URL || 'postgresql://source_user@localhost/source_database',
    TARGET_DATABASE_URL: process.env.TARGET_DATABASE_URL || 'postgresql://target_user@localhost/target_database',
    DATABASE_URL: process.env.DATABASE_URL || 'postgresql://target_user@localhost/target_database',
    SENTRY_ENABLED: process.env.SENTRY_ENABLED,
    SENTRY_DSN: process.env.SENTRY_DSN,
    SENTRY_ENVIRONMENT: process.env.SENTRY_ENVIRONMENT || 'development',
    SENTRY_MAX_BREADCRUMBS: process.env.SENTRY_MAX_BREADCRUMBS,
    SENTRY_DEBUG: process.env.SENTRY_DEBUG,
    SENTRY_MAX_VALUE_LENGTH: 1000,
    EXPONENTIAL_RETRY_DELAY: process.env.EXPONENTIAL_RETRY_DELAY || 1000,
    REDIS_URL: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
    NOTIFICATIONS,
  };
};

const extractInteger = function(arg) {
  return parseInt(arg, 10);
};

// Contrairement à `extractInteger() || defaut`, laisse passer la valeur 0.
const extractIntegerWithDefault = function(arg, defaultValue) {
  const value = parseInt(arg, 10);
  return isNaN(value) ? defaultValue : value;
};
export { extractConfigurationFromEnvironment };
