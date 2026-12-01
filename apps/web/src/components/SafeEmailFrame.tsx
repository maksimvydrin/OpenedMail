import { useEffect, useId, useMemo, useRef, useState } from 'react';

interface SafeEmailFrameProps {
  html: string;
  showImages: boolean;
}

export function SafeEmailFrame({ html, showImages }: SafeEmailFrameProps) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(400);
  const frameId = useId();

  const srcDoc = useMemo(() => {
    const processedHtml = showImages
      ? html.replaceAll('data-blocked-src="', 'src="')
      : html;

    return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'none'; img-src https: http: data: cid:; style-src 'unsafe-inline'; script-src 'unsafe-inline';"
    />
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
    ${processedHtml}
    <script>
      function notifyHeight() {
        const h = Math.max(
          document.body.scrollHeight,
          document.documentElement.scrollHeight
        );
        window.parent.postMessage({ type: 'OPENEDMAIL_RESIZE', frameId: ${JSON.stringify(frameId)}, height: h }, '*');
      }
      window.addEventListener('load', notifyHeight);
      new ResizeObserver(notifyHeight).observe(document.body);
      notifyHeight();
    </script>
  </body>
</html>`;
  }, [html, showImages, frameId]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.source === iframeRef.current?.contentWindow &&
        event.data?.type === 'OPENEDMAIL_RESIZE' &&
        event.data?.frameId === frameId &&
        typeof event.data?.height === 'number'
      ) {
        setHeight(Math.max(200, event.data.height + 16));
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [frameId]);

  return (
    <iframe
      ref={iframeRef}
      title="Содержимое письма"
      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"
      srcDoc={srcDoc}
      style={{ height: `${height}px` }}
      className="w-full rounded-lg border border-zinc-800 bg-white"
    />
  );
}