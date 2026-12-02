import sanitizeHtml from 'sanitize-html';

export interface SanitizeResult {
  html: string;
  hasBlockedImages: boolean;
}

/**
 * sanitize-html не экранирует значения, которые возвращает `transformTags`.
 * Сырая кавычка в таком значении закрыла бы атрибут и позволила письму вставить
 * собственные атрибуты (например, обработчик события) в итоговый HTML.
 */
function escapeHtml(value: string, quote: boolean): string {
  let out = value.replace(/&(?![a-zA-Z0-9#]+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  if (quote) {
    out = out.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  return out;
}

/**
 * Значения атрибутов в transformTags приходят уже раскодированными из сущностей
 * (`&quot;` -> `"`), а sanitize-html выдаёт их без экранирования. Экранируем всё,
 * включая `=` и обратную косую черту, и убираем `\r\n\t`: иначе значение,
 * оканчивающееся на `=`, при пере-парсинге вылезло бы в новый «некавыченный»
 * атрибут.
 */
function escapeAttr(tagName: string, attribs: Record<string, string>) {
  const escaped: Record<string, string> = {};
  for (const [key, value] of Object.entries(attribs)) {
    escaped[key] = escapeHtml(value.replace(/[\r\n\t]/g, ' '), true)
      .replace(/=/g, '&#61;')
      .replace(/\\/g, '&#92;');
  }
  return { tagName, attribs: escaped };
}

export function sanitizeEmailHtml(
  rawHtml: string,
  blockExternalImages = true
): SanitizeResult {
  let hasBlockedImages = false;

  const html = sanitizeHtml(rawHtml, {
    allowedTags: sanitizeHtml.defaults.allowedTags.concat([
      'img',
      'h1',
      'h2',
      'span',
      'div',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td',
    ]),
    allowedAttributes: {
      '*': ['style', 'class', 'align', 'valign', 'width', 'height', 'bgcolor'],
      a: ['href', 'name', 'target', 'rel'],
      img: ['src', 'alt', 'title', 'width', 'height', 'data-blocked-src'],
    },
    allowedSchemes: ['http', 'https', 'mailto', 'cid', 'data'],
    allowedSchemesByTag: {
      a: ['http', 'https', 'mailto'],
      img: ['http', 'https', 'cid', 'data'],
    },
    // sanitize-html не экранирует значения, возвращённые из transformTags:
    // сырая кавычка в href/src закрыла бы атрибут и позволила письму добавить
    // свои атрибуты (обработчики событий и т.п.) в итоговый HTML.
    transformTags: {
      a: (tagName, attribs) =>
        escapeAttr(tagName, {
          ...attribs,
          target: '_blank',
          rel: 'noopener noreferrer',
        }),
      img: (tagName, attribs) => {
        const src = attribs.src ?? '';
        const isExternal = /^https?:\/\//i.test(src);

        // Inline-картинки data: разрешаем только растровые форматы: data:image/svg+xml
        // может содержать скрипты и внешние ссылки.
        if (/^data:/i.test(src) && !/^data:image\/(png|gif|jpe?g|webp|bmp);/i.test(src)) {
          const { src: _removed, ...rest } = attribs;
          return escapeAttr(tagName, rest);
        }

        if (blockExternalImages && isExternal) {
          hasBlockedImages = true;
          const { src: _removed, ...rest } = attribs;
          return escapeAttr(tagName, { ...rest, 'data-blocked-src': src });
        }

        return escapeAttr(tagName, attribs);
      },
    },
  });

  return { html, hasBlockedImages };
}