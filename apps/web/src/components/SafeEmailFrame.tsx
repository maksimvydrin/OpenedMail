import { useEffect, useId, useMemo, useRef, useState } from 'react';

interface SafeEmailFrameProps {
  html: string;
  showImages: boolean;
}

/** Скрипт только на ASCII: CSP считается по исходным байтам. */
function buildResizeScript(frameId: string): string {
  const id = JSON.stringify(frameId);
  return (
    '(function(){' +
    'function n(){var h=Math.max(document.body.scrollHeight,document.documentElement.scrollHeight);' +
    `window.parent.postMessage({type:"OPENEDMAIL_RESIZE",frameId:${id},height:h},"*")}` +
    'window.addEventListener("load",n);' +
    'if("ResizeObserver"in window){new ResizeObserver(n).observe(document.body)}' +
    'n()' +
    '})();'
  );
}

/** Нулевой элемент-маркер: отделяет наше содержимое от тегов, «захваченных» письмом. */
const BOUNDARY = '<div id="openedmail-boundary"></div>';

/** Тот же маркер, но пустой: если письмо «захватило» хвост документа, эти теги
 *  окажутся внутри его последнего элемента — безымянный div не ломает вёрстку. */
const EMPTY_CLOSER = '<div></div>';

function closingTagFor(tag: string): string {
  const name = tag.split(/[\s/>]/)[0] ?? '';
  return `</${name}>`;
}

async function sha256Base64(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  const bytes = new Uint8Array(digest);
  return btoa(String.fromCharCode(...bytes));
}

export function SafeEmailFrame({ html, showImages }: SafeEmailFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(400);
  const frameId = useId();
  const [scriptHash, setScriptHash] = useState<string | null>(null);

  const script = useMemo(() => buildResizeScript(frameId), [frameId]);

  useEffect(() => {
    let cancelled = false;
    void sha256Base64(script).then((hash) => {
      if (!cancelled) setScriptHash(`'sha256-${hash}'`);
    });
    return () => {
      cancelled = true;
    };
  }, [script]);

  const srcDoc = useMemo(() => {
    const processedHtml = (showImages
      ? html.replaceAll('data-blocked-src="', 'src="')
      : html
    )
      // Внешняя страница, чьё содержимое попало в письмо, могла закрыть
      // `</noscript>` и встать внутрь него: тогда финальный `</body>` «захватывает»
      // всё, что мы добавим ниже, и наши теги склеиваются с её тегами.
      // Восстанавливаем контекст: закрываем noscript сразу и добиваем последний тег письма.
      .replace(/<\/noscript\s*>/gi, '')
      .replace(/<noscript\b[^>]*>/gi, '<noscript></noscript>');

    const tailTag = processedHtml.trimEnd().match(/<(\/[a-zA-Z][^>]*|[a-zA-Z][^>]*)>$/)?.[1];
    const afterEmail = tailTag ? closingTagFor(tailTag) + EMPTY_CLOSER : EMPTY_CLOSER;
    const source = processedHtml + afterEmail;

    // Без хеша скрипт не запустить — просто ждём следующий рендер.
    const csp = scriptHash
      ? `default-src 'none'; img-src https: http: data: cid:; style-src 'unsafe-inline'; script-src ${scriptHash}; form-action 'none'; base-uri 'none'; frame-src 'none';`
      : `default-src 'none'; img-src https: http: data: cid:; style-src 'unsafe-inline'; script-src 'none';`

    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <style>
      body {
        margin: 0;
        padding: 16px;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        font-size: 14px;
        line-height: 1.5;
        color: #18181b;
        background-color: #ffffff;
        overflow-wrap: break-word;
      }
      img { max-width: 100%; height: auto; }
      pre { white-space: pre-wrap; }
    </style>
  </head>
  <body>
    ${source}
    ${BOUNDARY}
    ${scriptHash ? `<script>${script}</script>` : ''}
  </body>
</html>`;
  }, [html, showImages, script, scriptHash]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.source === iframeRef.current?.contentWindow &&
        event.data?.type === 'OPENEDMAIL_RESIZE' &&
        event.data?.frameId === frameId &&
        typeof event.data?.height === 'number'
      ) {
        setHeight(Math.max(200, Math.min(event.data.height + 16, 20000)));
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frameId]);

  return (
    <iframe
      ref={iframeRef}
      title="Содержимое письма"
      // Без allow-same-origin и allow-popups: письмо не получает ни доступа
      // к нашей сессии, ни window.opener в открытых окнах.
      sandbox="allow-scripts"
      srcDoc={srcDoc}
      style={{ height: `${height}px` }}
      className="w-full rounded-lg border border-zinc-800 bg-white"
    />
  );
}
