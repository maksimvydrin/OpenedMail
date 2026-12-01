import sanitizeHtml from 'sanitize-html';

export interface SanitizeResult {
  html: string;
  hasBlockedImages: boolean;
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
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: {
          ...attribs,
          target: '_blank',
          rel: 'noopener noreferrer',
        },
      }),
      img: (tagName, attribs) => {
        const src = attribs.src ?? '';
        const isExternal = /^https?:\/\//i.test(src);

        if (blockExternalImages && isExternal) {
          hasBlockedImages = true;
          const { src: _removed, ...rest } = attribs;
          return {
            tagName,
            attribs: {
              ...rest,
              'data-blocked-src': src,
            },
          };
        }

        return { tagName, attribs };
      },
    },
  });

  return { html, hasBlockedImages };
}