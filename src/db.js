'use strict';

function useSupabase() {
  return Boolean(
    process.env.SUPABASE_URL &&
      (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY) &&
      process.env.DB_DRIVER !== 'sqlite'
  );
}

const adapter = useSupabase() ? require('./db-supabase') : require('./db-sqlite');

module.exports = {
  ...adapter,
  backendName: useSupabase() ? 'supabase' : 'sqlite',
};
