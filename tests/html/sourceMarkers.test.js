import fs from 'fs';
import path from 'path';
import { hbfm } from 'marked-hbfm';
import { markSourceBlocks, splitIntoPaginationChunks } from '../../client/homebrew/brewRenderer/sourceMarkers.js';

const MARKER_HTML = /<span class='hbSourceMarker' data-hb-src='\d+' style='display:none'><\/span>/g;
const MARKER_SOURCE = /<!--hbsrc:(\d+)-->\n/g;
const strip = (html)=>html.replace(MARKER_HTML, '');

const sample = [
	'# Title',
	'',
	'Some *text* here.',
	'',
	'- one',
	'- two',
	'',
	'> quote',
	'',
	'```',
	'code',
	'```',
	'',
	'\\column',
	'',
	'Last paragraph.',
	'',
].join('\n');

describe('markSourceBlocks', ()=>{
	test('markers do not change the rendered output', ()=>{
		expect(strip(hbfm.render(markSourceBlocks(sample, 0), 0))).toBe(hbfm.render(sample, 0));
	});

	test('rendered output contains one hidden marker per top-level block', ()=>{
		const html = hbfm.render(markSourceBlocks(sample, 0), 0);
		expect(html.match(MARKER_HTML)?.length).toBe(7);
	});

	test('marker offsets point at the start of a line in the source', ()=>{
		const offsets = [...markSourceBlocks(sample, 0).matchAll(MARKER_SOURCE)].map((match)=>Number(match[1]));
		expect(offsets.length).toBe(7);
		offsets.forEach((offset)=>{
			expect(offset === 0 || sample[offset - 1] === '\n').toBe(true);
			expect(sample[offset]).not.toMatch(/\s/);
		});
		expect(sample.slice(offsets[0])).toMatch(/^# Title/);
		expect(sample.slice(offsets[1])).toMatch(/^Some \*text\*/);
	});

	test('base offset shifts every marker', ()=>{
		const offsets = [...markSourceBlocks(sample, 100).matchAll(MARKER_SOURCE)].map((match)=>Number(match[1]));
		expect(Math.min(...offsets)).toBe(100);
	});

	test('real brew text keeps markers invisible', ()=>{
		const file = path.join(__dirname, '../../../markdown/cheat-sheet-converted.md');
		if(!fs.existsSync(file)) return;
		const text = fs.readFileSync(file, 'utf8').replace(/\r\n?/g, '\n');
		expect(strip(hbfm.render(markSourceBlocks(text, 0), 0))).toBe(hbfm.render(text, 0));
	});

	test('standard markdown links and images do not disable source markers', ()=>{
		const withImageAndLink = '# Heading\n\n![Der Einsame Berg](assets/image.png) {width:100%}\n\nSee [Erebor](https://example.com) for details.\n';
		const marked = markSourceBlocks(withImageAndLink, 0);
		const offsets = [...marked.matchAll(MARKER_SOURCE)].map((match)=>Number(match[1]));
		expect(offsets).toEqual([0, 11, 63]);
	});

	test('splitIntoPaginationChunks splits large sections at top-level headings while preserving exact offsets', ()=>{
		const filler = `${'A paragraph of adventure text with details.\n\n'.repeat(130)}`;
		const doc = `# Chapter One\n\n${filler}{{note\n# Heading Inside Mustache\nStill inside note\n}}\n\n## Section Two\n\n${filler}# Chapter Three\n\nEnd.\n`;
		const chunks = splitIntoPaginationChunks(doc, 100);
		expect(chunks.length).toBe(3);
		expect(chunks.map((c)=>c.text).join('')).toBe(doc);
		chunks.forEach((chunk)=>{
			expect(doc.slice(chunk.offset - 100, chunk.offset - 100 + chunk.text.length)).toBe(chunk.text);
		});
		expect(chunks[1].text.startsWith('## Section Two')).toBe(true);
		expect(chunks[2].text.startsWith('# Chapter Three')).toBe(true);
	});
});
