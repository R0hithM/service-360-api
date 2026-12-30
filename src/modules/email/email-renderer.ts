import fs from 'node:fs';
import path from 'node:path';
import Handlebars from 'handlebars';
import { convert as htmlToText } from 'html-to-text';
import juice from 'juice';
import { env, isDevelopment } from '../../config/env';

/**
 * Renders HTML emails from Handlebars templates in <repo>/templates/email
 * (outside src: read at runtime, not compiled).
 *
 *   layouts/main.hbs   shared branded shell ({{{body}}} slot)
 *   partials/*.hbs     reusable blocks: {{> button}}, {{> info-table}}, {{> otp-code}}
 *   <name>.hbs         one body per email
 *
 * Resolved from this file, not process.cwd(): src/modules/email (ts-node) and
 * dist/modules/email (compiled) are both three levels below the repo root.
 */
const TEMPLATES_DIR = path.join(__dirname, '../../../templates/email');

export interface RenderedEmail {
  html: string;
  text: string;
}

export interface EmailTemplateContext {
  subject: string;
  /** Inbox preview line, hidden in the body. */
  preheader?: string;
  [key: string]: unknown;
}

const hbs = Handlebars.create();
const templateCache = new Map<string, Handlebars.TemplateDelegate>();
let partialsLoaded = false;

/**
 * Rows for the info-table partial from label/value pairs, skipping empty values:
 * (rows "Ticket" ticketNumber "Technician" technicianName)
 */
hbs.registerHelper('rows', (...args: unknown[]) => {
  const pairs = args.slice(0, -1); // the last argument is the Handlebars options object
  const rows: { label: string; value: string }[] = [];
  for (let i = 0; i + 1 < pairs.length; i += 2) {
    const value = pairs[i + 1];
    if (value !== undefined && value !== null && value !== '') {
      rows.push({ label: String(pairs[i]), value: String(value) });
    }
  }
  return rows;
});

/** In development templates are re-read on every render so .hbs edits show without a restart. */
function loadPartials(): void {
  if (partialsLoaded && !isDevelopment()) return;
  const dir = path.join(TEMPLATES_DIR, 'partials');
  for (const file of fs.readdirSync(dir)) {
    if (!file.endsWith('.hbs')) continue;
    hbs.registerPartial(path.basename(file, '.hbs'), fs.readFileSync(path.join(dir, file), 'utf8'));
  }
  partialsLoaded = true;
}

function getTemplate(name: string): Handlebars.TemplateDelegate {
  const cached = isDevelopment() ? undefined : templateCache.get(name);
  if (cached) return cached;
  const compiled = hbs.compile(fs.readFileSync(path.join(TEMPLATES_DIR, `${name}.hbs`), 'utf8'));
  templateCache.set(name, compiled);
  return compiled;
}

/**
 * Renders <templateName>.hbs inside the layout, inlines the CSS (many email
 * clients ignore <style>) and builds the plain-text version.
 */
export function renderEmail(templateName: string, context: EmailTemplateContext): RenderedEmail {
  loadPartials();
  const fullContext = {
    ...context,
    assetsUrl: env.EMAIL_ASSETS_BASE_URL,
    year: new Date().getFullYear(),
  };
  const body = getTemplate(templateName)(fullContext);
  const html = juice(getTemplate('layouts/main')({ ...fullContext, body }), {
    removeStyleTags: false,
    preserveMediaQueries: true,
  });
  const text = htmlToText(html, {
    wordwrap: 100,
    selectors: [
      { selector: '.preheader', format: 'skip' },
      { selector: '.header', format: 'skip' },
      { selector: 'img', format: 'skip' },
      { selector: 'a', options: { hideLinkHrefIfSameAsText: true } },
      { selector: 'h1', options: { uppercase: false } },
      { selector: 'table.card-data', format: 'dataTable' },
    ],
  });
  return { html, text };
}
