// Show the Honors Program contact email (from Settings) on the data page, if one is set.
import { api } from './ui.js';

try {
  const { settings } = await api('/api/config');
  if (settings.contactEmail) {
    const link = document.querySelector('[data-contact-link]');
    link.href = `mailto:${settings.contactEmail}`;
    link.textContent = settings.contactEmail;
    document.querySelector('[data-contact]').hidden = false;
  }
} catch {
  // The page reads fine without it.
}
