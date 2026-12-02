import { describe, expect, it } from 'vitest';
import { parseMimeEmail } from './parse.js';

describe('parseMimeEmail', () => {
  it('корректно декодирует UTF-8 кириллицу и RFC 2047 заголовки', async () => {
    const raw = Buffer.from(
      [
        'From: =?UTF-8?B?0JjQstCw0L0g0J/QtdGC0YDQvtCy?= <ivan@example.com>',
        'To: user@example.com',
        'Subject: =?UTF-8?B?0J/RgNC40LLQtdGCLCDQvNC40YAh?=',
        'Content-Type: text/plain; charset=utf-8',
        '',
        'Проверка кириллицы и эмодзи 🚀',
      ].join('\r\n'),
      'utf-8'
    );

    const result = await parseMimeEmail(raw);

    expect(result.from[0]).toEqual({
      name: 'Иван Петров',
      address: 'ivan@example.com',
    });
    expect(result.subject).toBe('Привет, мир!');
    expect(result.text?.trim()).toBe('Проверка кириллицы и эмодзи 🚀');
  });

  it('корректно декодирует старую кодировку Windows-1251', async () => {
    // Слово "Привет" в байтах Windows-1251
    const win1251Body = Buffer.from([0xcf, 0xf0, 0xe8, 0xe2, 0xe5, 0xf2]);
    const headers = Buffer.from(
      [
        'From: old@example.com',
        'Subject: Test 1251',
        'Content-Type: text/plain; charset=windows-1251',
        '',
        '',
      ].join('\r\n'),
      'ascii'
    );

    const result = await parseMimeEmail(Buffer.concat([headers, win1251Body]));
    expect(result.text?.trim()).toBe('Привет');
  });

  it('вырезает XSS-скрипты и блокирует внешние картинки по умолчанию', async () => {
    const raw = Buffer.from(
      [
        'From: promo@example.com',
        'Subject: HTML Test',
        'Content-Type: text/html; charset=utf-8',
        '',
        '<div><script>alert(1)</script><p>Текст</p><a href="https://example.com">Ссылка</a><img src="https://tracker.test/pixel.png" /></div>',
      ].join('\r\n'),
      'utf-8'
    );

    const result = await parseMimeEmail(raw);

    expect(result.safeHtml).not.toContain('<script>');
    expect(result.safeHtml).toContain('rel="noopener noreferrer"');
    expect(result.safeHtml).toContain('target="_blank"');
    expect(result.safeHtml).not.toMatch(/\ssrc="https:\/\/tracker\.test/);
    expect(result.safeHtml).toContain('data-blocked-src="https://tracker.test/pixel.png"');
    expect(result.hasBlockedImages).toBe(true);
  });
});
describe('sanitizeEmailHtml', () => {
  it('не позволяет выйти из атрибута через кавычку в href', async () => {
    const { sanitizeEmailHtml } = await import('./sanitize.js');
    const { html } = sanitizeEmailHtml(
      `<a href="https://x.test/\" onclick=\"alert(2)">link</a>`
    );

    expect(html).not.toMatch(/[\s"']onclick=/i);
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('не даёт собрать обработчик из хвоста src', async () => {
    const { sanitizeEmailHtml } = await import('./sanitize.js');
    // Кавычка приходит HTML-сущностью, после декодирования экранируется заново.
    for (const src of ['https://x.test/a.png&#34; onerror=alert(1) x=', "https://x.test/a.png&#39; onerror=alert(1) x="]) {
      const { html } = sanitizeEmailHtml(`<img src="${src}" />`);
      // Единственные атрибуты — data-blocked-src и (возможно) ничего больше
      const attrs = [...html.matchAll(/\s([a-zA-Z-]+)=/g)].map((m) => m[1]!.toLowerCase());
      expect(attrs).toEqual(['data-blocked-src']);
      expect(html).not.toMatch(/[\s"']onerror=/i);
    }
  });

  it('удаляет data: картинки нерастровых форматов', async () => {
    const { sanitizeEmailHtml } = await import('./sanitize.js');
    const svg = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=';
    const png = 'data:image/png;base64,iVBORw0KGgo=';
    const { html } = sanitizeEmailHtml(`<img src="${svg}" /><img src="${png}" />`);

    expect(html).not.toContain('svg+xml');
    expect(html).toContain('data:image/png');
  });
});
