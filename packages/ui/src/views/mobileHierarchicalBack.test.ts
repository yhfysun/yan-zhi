import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = resolve(__dirname, '../../../..');
const read = (rel: string) => readFileSync(resolve(root, 'packages/ui/src', rel), 'utf8');
const sentiment = read('views/Sentiment.vue');
const library = read('views/LibraryView.vue');
const shell = read('components/common/MobilePageShell.vue');

describe('移动端逐级 URL 与返回栈', () => {
  it('舆情正文点击对应 ?read= 路由，系统返回只关闭正文不跳回菜单', () => {
    expect(sentiment).toContain("query: { ...sentimentRoute.query, read: readId }");
    expect(sentiment).toContain("watch(() => sentimentRoute.query.read");
    expect(sentiment).toContain("document.addEventListener('yz:mobile-back', onSentimentMobileBack)");
    expect(sentiment).toContain('sentimentRouter.back()');
  });

  it('图书馆阅读器对应 ?book= 路由，课程书目跳转带科目参数可逐级回退', () => {
    expect(library).toContain("query: { ...route.query, book: id }");
    expect(library).toContain("watch(() => route.query.book");
    expect(library).toContain("document.addEventListener('yz:mobile-back', onLibraryMobileBack)");
    expect(library).toContain("query: subjectKey ? { subject: subjectKey } : {}");
  });

  it('移动端页面壳无历史时按父级回落，不再直接 replace 到初始菜单', () => {
    expect(shell).toContain('if (st?.back || window.history.length > 1)');
    expect(shell).toContain("router.replace(parent || '/settings')");
    expect(shell).not.toContain("void router.replace('/chat')");
  });
});
