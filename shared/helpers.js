import _       from 'lodash';
import * as yaml from 'js-yaml';
import request from '../client/homebrew/utils/request-middleware.js';

// Convert the templates from a brew to a Snippets Structure.
const brewSnippetsToJSON = (menuTitle, userBrewSnippets, themeBundleSnippets=null, full=true)=>{
	const textSplit  = /^(\\snippet +.+\n)/gm;
	const mpAsSnippets = [];
	// Snippets from Themes first.
	if(themeBundleSnippets) {
		for (const themes of themeBundleSnippets) {
			if(typeof themes !== 'string') {
				const userSnippets = [];
				const snipSplit = themes.snippets.trim().split(textSplit).slice(1);
				for (let snips = 0; snips < snipSplit.length; snips+=2) {
					if(!snipSplit[snips].startsWith('\\snippet ')) break;
					const snippetName = snipSplit[snips].split(/\\snippet +/)[1].split('\n')[0].trim();
					if(snippetName.length != 0) {
						userSnippets.push({
							name : snippetName,
							icon : '',
							gen  : snipSplit[snips + 1].replace(/\n$/, ''),
						});
					}
				}
				if(userSnippets.length > 0) {
					mpAsSnippets.push({
						name        : themes.name,
						icon        : '',
						gen         : '',
						subsnippets : userSnippets
					});
				}
			}
		}
	}
	// Local Snippets
	if(userBrewSnippets) {
		const userSnippets = [];
		const snipSplit = userBrewSnippets.trim().split(textSplit).slice(1);
		for (let snips = 0; snips < snipSplit.length; snips+=2) {
			if(!snipSplit[snips].startsWith('\\snippet ')) break;
			const snippetName = snipSplit[snips].split(/\\snippet +/)[1].split('\n')[0].trim();
			if(snippetName.length != 0) {
				const subSnip = {
					name : snippetName,
					gen  : snipSplit[snips + 1].replace(/\n$/, ''),
				};
				// if(full) subSnip.icon = '';
				userSnippets.push(subSnip);
			}
		}
		if(userSnippets.length) {
			mpAsSnippets.push({
				name        : menuTitle,
				// icon        : '',
				subsnippets : userSnippets
			});
		}
	}

	const returnObj = {
		snippets : mpAsSnippets
	};

	if(full) {
		returnObj.groupName = 'Brew Snippets';
		returnObj.icon = 'fas fa-th-list';
		returnObj.view = 'text';
	}

	return returnObj;
};

const yamlSnippetsToText = (yamlObj)=>{
	if(typeof yamlObj == 'string') return yamlObj;

	let snippetsText = '';

	for (const snippet of yamlObj) {
		for (const subSnippet of snippet.subsnippets) {
			snippetsText = `${snippetsText}\\snippet ${subSnippet.name}\n${subSnippet.gen || ''}\n`;
		}
	}
	return snippetsText;
};

const splitTextStyleAndMetadata = (brew)=>{
	brew.text = brew.text.replaceAll('\r\n', '\n');
	if(brew.text.startsWith('```metadata')) {
		const index = brew.text.indexOf('\n```\n\n');
		const metadataSection = brew.text.slice(11, index + 1);
		const metadata = yaml.load(metadataSection);
		Object.assign(brew, _.pick(metadata, ['title', 'description', 'tags', 'renderer', 'theme', 'lang', 'styleTemplate', 'mounts']));
		brew.snippets = yamlSnippetsToText(_.pick(metadata, ['snippets']).snippets || '');

		brew.bleedSize = { ...metadata.bleedSize };
		brew.safetySpace = { ...metadata.safetySpace };
		brew.trimSize  = { ...metadata.trimSize };
		brew.columns = metadata?.columns;
		brew.columnGutter = metadata?.columnGutter;
		brew.license = metadata?.license;
		brew.legalAuthors = metadata.legalAuthors;

		brew.text = brew.text.slice(index + 6);
	}
	if(brew.text.startsWith('```css')) {
		const index = brew.text.indexOf('\n```\n\n');
		brew.style = brew.text.slice(7, index + 1);
		brew.text = brew.text.slice(index + 6);
	}

	// Handle old brews that still have empty strings in the tags metadata
	if(typeof brew.tags === 'string') brew.tags = brew.tags ? [brew.tags] : [];
};

// Wait for everything the print output depends on (automatic pagination, lazy images).
const prepareBrewForPrint = async ()=>{
	const preparation = [];
	document.dispatchEvent(new CustomEvent('print:startprep', { detail: { waitUntil: (promise)=>preparation.push(promise) } }));
	await Promise.all(preparation);
	await new Promise((resolve)=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
	const iframeDoc = window.frames['BrewRenderer'].contentDocument;

	// get all img elements with lazy loading (currently only elements generated through MarkedJS)
	const lazyImages = [...iframeDoc.querySelectorAll('img[loading="lazy"]')];
	lazyImages.forEach((img)=>{ img.loading = 'eager'; });

	// waits for images to load before resolving promise and opening print dialog
	await Promise.all(
		lazyImages
						.filter((img)=>!img.complete)
						.map((img)=>new Promise((resolve)=>{ img.onload = resolve; img.onerror = resolve; }))
	);
	return iframeDoc;
};

const printCurrentBrew = async ()=>{
	if(window.typeof !== 'undefined') {
		try {
			const iframeDoc = await prepareBrewForPrint();
			window.frames['BrewRenderer'].contentWindow.print();

			//Force DOM reflow; Print dialog causes a repaint, and @media print CSS somehow makes out-of-view pages disappear
			const node = iframeDoc.getElementsByClassName('brewRenderer').item(0);
			node.style.display='none';
			node.offsetHeight; // accessing this is enough to trigger a reflow
			node.style.display='';
		} finally {
			// when lazy load images have all been loaded, and the doc re-rendered for print preview, emit 'finished' event.
			document.dispatchEvent(new CustomEvent('print:finishedprep'));
		}
	}
};

// Snapshot the rendered preview as a static HTML document for the server-side PDF export.
// Headings deeper than outlineDepth get role="none" so Chrome leaves them out of the PDF bookmarks.
const serializeBrewDocument = (iframeDoc, { outlineDepth = 3, title = '' } = {})=>{
	const root = iframeDoc.documentElement.cloneNode(true);
	// the <title> becomes the PDF's document title
	if(title) {
		let titleEl = root.querySelector('head > title');
		if(!titleEl) {
			titleEl = iframeDoc.createElement('title');
			root.querySelector('head').prepend(titleEl);
		}
		titleEl.textContent = title;
	}
	const skipped = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].slice(outlineDepth).join(',');
	if(skipped) root.querySelectorAll(skipped).forEach((heading)=>heading.setAttribute('role', 'none'));
	root.querySelectorAll('.toc h1, .toc h2, .toc h3, .toc h4, .toc h5, .toc h6').forEach((heading)=>{ if(!heading.matches('.toc > h1, .toc > h2, .toc > h3')) heading.setAttribute('role', 'none'); });
	root.querySelectorAll('script, .toolBar, .headerNav, .imageEditor').forEach((el)=>el.remove());
	root.querySelectorAll('img[loading="lazy"]').forEach((img)=>img.setAttribute('loading', 'eager'));

	// The server renders the snapshot from its own URL; keep relative links resolving like they do in the preview.
	const head = root.querySelector('head');
	let base = head.querySelector('base[href]');
	if(!base) {
		base = iframeDoc.createElement('base');
		head.prepend(base);
	}
	const baseUrl = new URL(iframeDoc.baseURI);
	base.setAttribute('href', baseUrl.origin === window.location.origin ? `${baseUrl.pathname}${baseUrl.search}` : baseUrl.href);
	base.removeAttribute('target');
	return `<!DOCTYPE html>\n${root.outerHTML}`;
};

// Render the brew to a PDF with bookmarks (outline) built from its headings, via headless Chrome on the server.
const exportCurrentBrewPdf = async (title = '')=>{
	if(typeof window === 'undefined') return;
	document.dispatchEvent(new CustomEvent('pdfexport:start'));
	try {
		const iframeDoc = await prepareBrewForPrint();
		const res = await fetch('/api/pdf-export', {
			method  : 'POST',
			headers : { 'Content-Type': 'application/json' },
			body    : JSON.stringify({ html: serializeBrewDocument(iframeDoc, { title }), title }),
		});
		if(!res.ok) {
			const body = await res.json().catch(()=>({}));
			throw new Error(body.message || `PDF export failed (${res.status})`);
		}
		const blob = await res.blob();
		const url = URL.createObjectURL(blob);
		const link = document.createElement('a');
		link.href = url;
		link.download = `${(title || 'brew').replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'brew'}.pdf`;
		document.body.appendChild(link);
		link.click();
		link.remove();
		setTimeout(()=>URL.revokeObjectURL(url), 60000);
	} finally {
		document.dispatchEvent(new CustomEvent('print:finishedprep'));
		document.dispatchEvent(new CustomEvent('pdfexport:finished'));
	}
};

const fetchThemeBundle = async (setError = ()=>{}, setThemeBundle = ()=>{}, renderer, theme)=>{
	if(!renderer || !theme) return;
	const res = await request
			.get(`/api/theme/${renderer}/${theme}`)
			.catch((err)=>{
				setError(err);
			});
	if(!res) {
		setThemeBundle({});
		return;
	}
	const themeBundle = res.body;
	themeBundle.joinedStyles = themeBundle.styles.map((style)=>`<style>${style}</style>`).join('\n\n');
	setThemeBundle(themeBundle);
	setError(null);
};

const debugTextMismatch = (clientTextRaw, serverTextRaw, label)=>{
	const clientText = clientTextRaw?.normalize('NFC') || '';
	const serverText = serverTextRaw?.normalize('NFC') || '';

	const clientBuffer = Buffer.from(clientText, 'utf8');
	const serverBuffer = Buffer.from(serverText, 'utf8');

	if(clientBuffer.equals(serverBuffer)) {
		console.log(`✅ ${label} text matches byte-for-byte.`);
		return;
	}

	console.warn(`❗${label} text mismatch detected.`);
	console.log(`Client length: ${clientBuffer.length}`);
	console.log(`Server length: ${serverBuffer.length}`);

	// Byte-level diff
	for (let i = 0; i < Math.min(clientBuffer.length, serverBuffer.length); i++) {
		if(clientBuffer[i] !== serverBuffer[i]) {
			console.log(`Byte mismatch at offset ${i}: client=0x${clientBuffer[i].toString(16)} server=0x${serverBuffer[i].toString(16)}`);
			break;
		}
	}

	// Char-level diff
	for (let i = 0; i < Math.min(clientText.length, serverText.length); i++) {
		if(clientText[i] !== serverText[i]) {
			const getMismatchContext = (text, index, name, size = 10)=>{
				const lower = Math.max(index - size, 0);
				const upper = Math.min(index + size, text.length);
				const slice = `${JSON.stringify(text.slice(lower, index)).slice(1, -1)}\u001B[31m${JSON.stringify(text[i]).slice(1, -1)}\u001B[0m${JSON.stringify(text.slice(index+1, upper)).slice(1, -1)}`;
				const lineNo = text.slice(0, index).split('\n').length;
				const code = `U+${text.charCodeAt(i).toString(16).toUpperCase()}`;

				return {
					name,
					lineNo,
					code,
					lower,
					upper,
					slice
				};
			};

			const boundSize = 10;

			const clientContext = getMismatchContext(clientText, i, 'Client', boundSize);
			const serverContext = getMismatchContext(serverText, i, 'Server', boundSize);

			const logContext = (context)=>{
				console.log(`  ${context.name} - line ${context.lineNo} : (${context.code})\t${context.slice}`);
			};

			console.log(`Char mismatch at index ${i}:`);
			logContext(clientContext);
			logContext(serverContext);
			break;
		}
	}
};

export {
	splitTextStyleAndMetadata,
	printCurrentBrew,
	exportCurrentBrewPdf,
	serializeBrewDocument,
	fetchThemeBundle,
	brewSnippetsToJSON,
	debugTextMismatch,
	yamlSnippetsToText
};
