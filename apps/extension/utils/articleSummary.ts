export interface ArticleTextBlock { tagName: string; text: string }

export function serializeArticleBlocks(blocks: ArticleTextBlock[]): string {
  return blocks.map(({ tagName, text }) => {
    const value = text.replace(/\s+/g, ' ').trim();
    if (!value) return '';
    const heading = /^H([1-6])$/.exec(tagName.toUpperCase());
    if (heading) return `${'#'.repeat(Number(heading[1]))} ${value}`;
    if (tagName.toUpperCase() === 'LI') return `- ${value}`;
    return value;
  }).filter(Boolean).join('\n\n');
}

export function extractReaderArticleText(article: HTMLElement, title?: string): string {
  const blocks: ArticleTextBlock[] = [];
  if (title?.trim()) blocks.push({ tagName: 'H1', text: title });
  const excludedSelector = [
    'nav', '[role="navigation"]', '.toc', '.navbox', '.metadata', '.reflist',
    '.references', '.mw-references-wrap', '[data-lexiweb-summary-content]',
  ].join(',');
  const excludedHeading = /^(references?|bibliography|external links?|further reading|notes?|citations?|sources?)$/i;
  let excludedLevel: number | null = null;
  article.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6,p,li,blockquote,figcaption,th,td').forEach((element) => {
    if (element.closest(excludedSelector)) return;
    const heading = /^H([1-6])$/.exec(element.tagName);
    if (heading) {
      const level = Number(heading[1]);
      const value = element.textContent?.replace(/\s+/g, ' ').trim() ?? '';
      if (excludedHeading.test(value)) {
        excludedLevel = level;
        return;
      }
      if (excludedLevel !== null) {
        if (level > excludedLevel) return;
        excludedLevel = null;
      }
    } else if (excludedLevel !== null) {
      return;
    }
    if (element.matches('p,blockquote') && element.closest('li')) return;
    if (element.matches('th,td') && element.querySelector('p,li,blockquote')) return;
    const clone = element.cloneNode(true) as HTMLElement;
    if (element.matches('li')) clone.querySelectorAll('ul,ol').forEach((nested) => nested.remove());
    const text = clone.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    if (!text || text.length > 1_500) return;
    blocks.push({ tagName: element.tagName, text });
  });
  return serializeArticleBlocks(blocks);
}
