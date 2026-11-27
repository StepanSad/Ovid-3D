import { describe, expect, it } from 'vitest';
import {
  buildTocNavIndex,
  findNavigationBlocks,
  findTocLikeBlocks,
  stripTocPageNumber,
} from '../../src/components/shelf3d/epubContents';

const body = (html: string) => new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html').body;
const shown = (els: Element[]) => els.map((e) => `${e.tagName.toLowerCase()}: ${(e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24)}`);

/** Навігація Gutenberg-івської «Аліси»: титул, рядок видання й «Contents» ведуть у цей самий файл, розділи — в інші. */
const aliceNav = buildTocNavIndex([
  { label: 'Alice’s Adventures in Wonderland', href: 'Text/11-h-0.htm.xhtml#pgepubid00000' },
  { label: 'THE MILLENNIUM FULCRUM EDITION 3.0', href: 'Text/11-h-0.htm.xhtml#pgepubid00001' },
  { label: 'Contents', href: 'Text/11-h-0.htm.xhtml#pgepubid00002' },
  { label: 'CHAPTER I. Down the Rabbit-Hole', href: 'Text/11-h-1.htm.xhtml#pgepubid00003' },
  { label: 'CHAPTER II. The Pool of Tears', href: 'Text/11-h-2.htm.xhtml#pgepubid00004' },
  { label: 'CHAPTER III. A Caucus-Race and a Long Tale', href: 'Text/11-h-3.htm.xhtml#pgepubid00005' },
  { label: 'CHAPTER IV. The Rabbit Sends in a Little Bill', href: 'Text/11-h-4.htm.xhtml#pgepubid00006' },
]);

const gutenbergFrontMatter = `
  <header><p>This eBook is for the use of anyone anywhere in the United States and most other parts of the world.</p></header>
  <h1 id="pgepubid00000">Alice’s Adventures in Wonderland</h1>
  <h2>by Lewis Carroll</h2>
  <h4 id="pgepubid00001">THE MILLENNIUM FULCRUM EDITION 3.0</h4>
  <hr/>
  <h2 id="pgepubid00002">Contents</h2>
  <table><tbody>
    <tr><td><a href="11-h-1.htm.xhtml#chap01">CHAPTER I.</a></td><td>Down the Rabbit-Hole</td></tr>
    <tr><td><a href="11-h-2.htm.xhtml#chap02">CHAPTER II.</a></td><td>The Pool of Tears</td></tr>
    <tr><td><a href="11-h-3.htm.xhtml#chap03">CHAPTER III.</a></td><td>A Caucus-Race and a Long Tale</td></tr>
    <tr><td><a href="11-h-4.htm.xhtml#chap04">CHAPTER IV.</a></td><td>The Rabbit Sends in a Little Bill</td></tr>
  </tbody></table>`;

describe('findTocLikeBlocks: the book’s own contents, however the publisher typeset it', () => {
  it('Gutenberg: a table where only “CHAPTER I.” is a link, plus the “Contents” heading; the title page stays', () => {
    const root = body(gutenbergFrontMatter);
    const found = findTocLikeBlocks(root, aliceNav, '11-h-0.htm.xhtml');
    expect(found).toEqual([root.querySelector('table'), root.querySelector('#pgepubid00002')]);
    expect(shown(found)[1]).toBe('h2: Contents');
    // the headings the navigation points AT are content, not a list of links
    for (const id of ['pgepubid00000', 'pgepubid00001']) expect(found.some((f) => f.contains(root.querySelector(`#${id}`)))).toBe(false);
  });

  it('contents without any links, with dot leaders and page numbers', () => {
    const nav = buildTocNavIndex([
      { label: 'Розділ 1. Початок', href: 'ch1.xhtml' },
      { label: 'Розділ 2. Дорога', href: 'ch2.xhtml' },
      { label: 'Розділ 3. Кінець', href: 'ch3.xhtml' },
    ]);
    const root = body(`
      <p>Анотація: книжка про подорож.</p>
      <h2>Зміст</h2>
      <p>Розділ 1. Початок ........ 7</p>
      <p>Розділ 2. Дорога ...... 23</p>
      <p>Розділ 3. Кінець .... 41</p>`);
    const paragraphs = Array.from(root.querySelectorAll('p'));
    expect(findTocLikeBlocks(root, nav, 'front.xhtml')).toEqual([...paragraphs.slice(1), root.querySelector('h2')]);
  });

  it('number and title on separate lines (a contents page without a table)', () => {
    const root = body(`
      <div class="toc">
        <p>CHAPTER I.</p><p>Down the Rabbit-Hole</p>
        <p>CHAPTER II.</p><p>The Pool of Tears</p>
        <p>CHAPTER III.</p><p>A Caucus-Race and a Long Tale</p>
      </div>`);
    expect(findTocLikeBlocks(root, aliceNav, '11-h-0.htm.xhtml')).toEqual([root.querySelector('div.toc')]);
  });

  it('a one-file book: links to anchors further down the same file are contents, the chapters themselves are not', () => {
    const nav = buildTocNavIndex([
      { label: 'One', href: 'book.xhtml#c1' },
      { label: 'Two', href: 'book.xhtml#c2' },
      { label: 'Three', href: 'book.xhtml#c3' },
    ]);
    const root = body(`
      <ul><li><a href="#c1">One</a></li><li><a href="#c2">Two</a></li><li><a href="#c3">Three</a></li></ul>
      <h2 id="c1">One</h2><p>${'Text of the first chapter. '.repeat(10)}</p>
      <h2 id="c2">Two</h2><p>${'Text of the second chapter. '.repeat(10)}</p>
      <h2 id="c3">Three</h2><p>${'Text of the third chapter. '.repeat(10)}</p>`);
    expect(findTocLikeBlocks(root, nav, 'book.xhtml')).toEqual([root.querySelector('ul')]);
  });

  it('a short divider inside the list (“Part Two”) belongs to it; another heading before the list is not removed', () => {
    const nav = buildTocNavIndex([
      { label: 'Prologue', href: 'p.xhtml' },
      { label: 'The Storm', href: 'c1.xhtml' },
      { label: 'The Calm', href: 'c2.xhtml' },
      { label: 'Epilogue', href: 'e.xhtml' },
    ]);
    const root = body(`<h2>Preface</h2><div><p>Prologue</p><p>The Storm</p><p>Part Two</p><p>The Calm</p><p>Epilogue</p></div>`);
    expect(findTocLikeBlocks(root, nav, 'front.xhtml')).toEqual([root.querySelector('div')]);
  });

  it('a list inside a wrapper with its own heading: the list and the heading go, nothing else', () => {
    const root = body(`
      <div class="contents"><h3>Table of Contents</h3>
        <ol><li>CHAPTER I. Down the Rabbit-Hole</li><li>CHAPTER II. The Pool of Tears</li><li>CHAPTER III. A Caucus-Race and a Long Tale</li></ol>
      </div>
      <p>${'A long foreword that is part of the book. '.repeat(8)}</p>`);
    expect(findTocLikeBlocks(root, aliceNav, '11-h-0.htm.xhtml')).toEqual([root.querySelector('ol'), root.querySelector('h3')]);
  });
});

describe('findTocLikeBlocks: what must stay in the book', () => {
  it('a list of notes with backlinks is not contents', () => {
    const root = body(`
      <h2>Notes</h2>
      <p><a href="ch1.xhtml#r1">1</a> Терпляча (англ.).</p>
      <p><a href="ch1.xhtml#r2">2</a> Тут і далі примітки перекладача.</p>
      <p><a href="ch2.xhtml#r3">3</a> Стара назва міста.</p>`);
    expect(findTocLikeBlocks(root, aliceNav, 'notes.xhtml')).toEqual([]);
  });

  it('chapter headings separated by prose do not make a list', () => {
    const nav = buildTocNavIndex([
      { label: 'One', href: 'book.xhtml#c1' },
      { label: 'Two', href: 'book.xhtml#c2' },
      { label: 'Three', href: 'book.xhtml#c3' },
    ]);
    const root = body(`<h2 id="c1">One</h2><p>Text.</p><h2 id="c2">Two</h2><p>Text.</p><h2 id="c3">Three</h2><p>Text.</p>`);
    expect(findTocLikeBlocks(root, nav, 'book.xhtml')).toEqual([]);
  });

  it('title-page lines that the navigation points at stay, even three in a row', () => {
    const nav = buildTocNavIndex([
      { label: 'Alice’s Adventures in Wonderland', href: 'title.xhtml' },
      { label: 'by Lewis Carroll', href: 'title.xhtml' },
      { label: 'Illustrated by John Tenniel', href: 'title.xhtml' },
      { label: 'CHAPTER I. Down the Rabbit-Hole', href: 'ch1.xhtml' },
    ]);
    const root = body(`<p>Alice’s Adventures in Wonderland</p><p>by Lewis Carroll</p><p>Illustrated by John Tenniel</p>`);
    expect(findTocLikeBlocks(root, nav, 'title.xhtml')).toEqual([]);
  });

  it('long paragraphs are never entries, and a book with almost no navigation is left alone', () => {
    const long = buildTocNavIndex([
      { label: 'One', href: 'a.xhtml' },
      { label: 'Two', href: 'b.xhtml' },
      { label: 'Three', href: 'c.xhtml' },
    ]);
    const root = body(`<p>One ${'word '.repeat(60)}</p><p>Two ${'word '.repeat(60)}</p><p>Three ${'word '.repeat(60)}</p>`);
    expect(findTocLikeBlocks(root, long, 'x.xhtml')).toEqual([]);
    const tiny = buildTocNavIndex([{ label: 'Start', href: 'a.xhtml' }]);
    expect(findTocLikeBlocks(body('<p>Start</p><p>Start</p><p>Start</p>'), tiny, 'x.xhtml')).toEqual([]);
  });
});

describe('whole lists or nothing (Pride and Prejudice, Gutenberg)', () => {
  const prideNav = buildTocNavIndex([
    { label: 'PREFACE', href: '1342-h-0.htm.html#PREFACE' },
    { label: 'CHAPTER I.', href: '1342-h-0.htm.html#Chapter_I' },
    { label: 'CHAPTER II.', href: '1342-h-1.htm.html#CHAPTER_II' },
    { label: 'CHAPTER XXXII.', href: '1342-h-7.htm.html#CHAPTER_XXXII' },
    { label: 'CHAPTER XXXIII.', href: '1342-h-8.htm.html#CHAPTER_XXXIII' },
    { label: 'CHAPTER XXXIV.', href: '1342-h-8.htm.html#CHAPTER_XXXIV' },
    { label: '“Will you come and see me?”', href: '1342-h-6.htm.html#img1' },
    { label: '“On the stairs”', href: '1342-h-6.htm.html#img2' },
    { label: '“At the door”', href: '1342-h-6.htm.html#img3' },
  ]);

  it('a compact contents paragraph of inline links is never cut word by word; the old link rule takes it whole', () => {
    const root = body(`
      <div class="blk"><p class="toc">
        <a href="1342-h-0.htm.html#PREFACE">PREFACE.</a><br/>
        <a href="1342-h-0.htm.html#Chapter_I">Chapter: I., </a><a href="1342-h-1.htm.html#CHAPTER_II">II., </a>
        <a href="1342-h-7.htm.html#CHAPTER_XXXII">XXXII., </a><a href="1342-h-8.htm.html#CHAPTER_XXXIII">XXXIII., </a>
        <a href="1342-h-8.htm.html#CHAPTER_XXXIV">XXXIV.</a>
      </p></div>`);
    expect(findTocLikeBlocks(root, prideNav, '1342-h-0.htm.html')).toEqual([]);
    expect(findNavigationBlocks(root)).toEqual([root.querySelector('div.blk')]);
  });

  it('a list that the navigation describes only in part (a list of illustrations) stays whole', () => {
    const rows = ['Frontispiece', 'Title-page', 'Dedication', 'Mr. and Mrs. Bennet', '“I’m the tallest”', '“Protested he must be entirely mistaken”']
      .map((t, i) => `<tr><td>${t}</td><td><a href="1342-h-0.htm.html#page_${i}">${i + 1}</a></td></tr>`)
      .join('');
    const matched = ['“Will you come and see me?”', '“On the stairs”', '“At the door”']
      .map((t, i) => `<tr><td>${t}</td><td><a href="1342-h-6.htm.html#page_${181 + i}">${181 + i}</a></td></tr>`)
      .join('');
    const root = body(`<h2>List of Illustrations.</h2><table><tbody>${rows}${matched}</tbody></table>`);
    expect(findTocLikeBlocks(root, prideNav, '1342-h-0.htm.html')).toEqual([]);
  });
});

describe('stripTocPageNumber', () => {
  it('drops dot leaders and the page number, keeps lines without one', () => {
    expect(stripTocPageNumber('Розділ 3 ........ 45')).toBe('Розділ 3');
    expect(stripTocPageNumber('Prologue … 9')).toBe('Prologue');
    expect(stripTocPageNumber('Chapter One 17')).toBe('Chapter One');
    expect(stripTocPageNumber('CHAPTER I.')).toBe('CHAPTER I.');
    expect(stripTocPageNumber('1984')).toBe('1984');
    // a number that belongs to the title is cut too — the caller compares the whole line first
    expect(stripTocPageNumber('Розділ 3')).toBe('Розділ');
  });
});

describe('buildTocNavIndex', () => {
  it('keys labels like headingKey and keeps the target file (lower case, no folders) and anchor', () => {
    const nav = buildTocNavIndex([
      { label: 'CHAPTER I. Down the Rabbit-Hole', href: 'OEBPS/Text/Chapter01.XHTML#start' },
      { label: 'Epilogue', href: 'epilogue.xhtml' },
      { label: '  ', href: 'empty.xhtml' },
    ]);
    expect(nav.keys).toEqual(['chapter i down the rabbit hole', 'epilogue']);
    expect(nav.targets.get('chapter i down the rabbit hole')).toEqual([{ file: 'chapter01.xhtml', anchor: 'start' }]);
    expect(nav.targets.get('epilogue')).toEqual([{ file: 'epilogue.xhtml' }]);
  });
});
