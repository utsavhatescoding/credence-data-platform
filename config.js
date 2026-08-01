/**
 * Credence Data runtime configuration.
 *
 * Leave mode as "demo" for a local preview using the embedded sample dataset.
 * Change mode to "supabase" after completing the setup in README.md.
 * The publishable/anon key is designed to be used in the browser. Never place
 * a Supabase secret/service-role key in this file.
 */
window.CREDENCE_CONFIG = {
  mode: 'supabase',
  supabaseUrl: 'https://yomjftqedgxeiekxplha.supabase.co',
  supabasePublishableKey: 'sb_publishable_VYMSAJFgO70ZzGaBF1tHzw_MyZy6zAl',
  datasetSlug: 'brics-bank-credit-risk',
  sessionStorageKey: 'credence.session.v1'
};
