// Where people can write to whoever runs this site: an email address or a web address, from
// NEXT_PUBLIC_CONTACT. Until it is set, the Contact links are left out.
const raw = (process.env.NEXT_PUBLIC_CONTACT ?? '').trim();
export const CONTACT_URL: string | null = !raw ? null : /^https?:\/\//.test(raw) ? raw : raw.includes('@') ? `mailto:${raw}` : null;
