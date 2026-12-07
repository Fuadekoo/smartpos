/**
 * One message module per area of the app (shell, auth, pos…). English is the
 * source; Amharic and Afaan Oromo must provide every key (checked by tsc), so a
 * missing translation is a build error rather than a blank label.
 *
 * Keys are "<area>.<name>" and may contain {placeholders}.
 */
export function defineMessages<const T extends Record<string, string>>(messages: {
  en: T;
  am: { [K in keyof T]: string };
  om: { [K in keyof T]: string };
}) {
  return messages;
}
