/*eslint max-lines: ["warn", {"max": 300, "skipBlankLines": true, "skipComments": true}]*/
import brewRendererStylesUrl from './brewRenderer.less?url';
import headerNavStylesUrl from './headerNav/headerNav.less?url';
import imageEditorStylesUrl from './imageEditor/imageEditor.less?url';
import './brewRenderer.less';
import React, { useState, useRef, useMemo, useEffect } from 'react';
import _ from 'lodash';

import MarkdownLegacy from '@shared/markdownLegacy.js';
import { hbfm } from 'marked-hbfm';
import ErrorBar from './errorBar/errorBar.jsx';
import ToolBar  from './toolBar/toolBar.jsx';

//TODO: move to the brew renderer
import RenderWarnings from '@components/renderWarnings/renderWarnings.jsx';
import NotificationPopup from './notificationPopup/notificationPopup.jsx';
import Frame from 'react-frame-component';
import dedent from 'dedent';
import { printCurrentBrew } from '@shared/helpers.js';

import HeaderNav from './headerNav/headerNav.jsx';
import ImageEditor from './imageEditor/imageEditor.jsx';
import safeHTML from './safeHTML.js';
import AutomaticPages from './automaticPages.jsx';
import { markSourceBlocks, splitIntoPaginationChunks } from './sourceMarkers.js';
import PreviewReader from './previewReader.jsx';

const PAGEBREAK_REGEX_V3 = /^(?=\\page(?:break)?(?: *{[^\n{}]*})?$)/m;
const PAGEBREAK_REGEX_LEGACY = /\\page(?:break)?/m;
const COLUMNBREAK_REGEX_LEGACY = /\\column(:?break)?/m;

const TOOLBAR_STATE_KEY = 'HB_renderer_toolbarState';

const INITIAL_CONTENT = dedent`
	<!DOCTYPE html><html><head>
	<title>Rendered Brew Content</title>
	<link href='/homebrew/bundle.css' type="text/css" rel='stylesheet' />
	<link href="${brewRendererStylesUrl}" rel="stylesheet" />
	<link href="${headerNavStylesUrl}" rel="stylesheet" />
	<link href="${imageEditorStylesUrl}" rel="stylesheet" />
	<base target="_top">
	</head><body style='overflow: hidden'><div></div></body></html>`;


//v=====----------------------< Brew Page Component >---------------------=====v//
const BrewPage = (props)=>{
	props = {
		contents : '',
		index    : 0,
		...props
	};
	const pageRef   = useRef(null);
	const cleanText = safeHTML(props.contents);
	const pageNum   = props.index + 1;

	useEffect(()=>{
		if(!pageRef.current) return;

		// Observer for tracking which pages are at least 30% visible in the iframe
		const visibleObserver = new IntersectionObserver(
			(entries)=>entries.forEach((entry)=>{
				props.onVisibilityChange(pageNum, entry.isIntersecting, false); // add/remove page from array of visible pages.
			}),
			{ threshold: .3, rootMargin: '0px 0px 0px 0px'  } // detect when >30% of page is within bounds.
		);

		// Observer for tracking the page at the center of the iframe.
		const centerObserver = new IntersectionObserver(
			(entries)=>entries.forEach((entry)=>{
				if(entry.isIntersecting)
					props.onVisibilityChange(pageNum, true, true); // Set this page as the center page
			}),
			{ threshold: 0, rootMargin: '-50% 0px -50% 0px' } // Detect when the page is at the center
		);

		// attach observers to each `.page`
		visibleObserver.observe(pageRef.current);
		centerObserver.observe(pageRef.current);
		return ()=>{
			visibleObserver.disconnect();
			centerObserver.disconnect();
		};
	}, []);

	return <div className={props.className} id={`p${props.index + 1}`} data-index={props.index} ref={pageRef} style={props.style} {...props.attributes}>
	         <div className='columnWrapper' dangerouslySetInnerHTML={{ __html: cleanText }} />
	       </div>;
};


//v=====--------------------< Brew Renderer Component >-------------------=====v//
let renderedPages = [];
const pageTemplates = [];
let rawPages      = [];
let rawPageOffsets = [];
let renderedPageCache = new Map();

const BrewRenderer = (props)=>{
	props = {
		text                       : '',
		style                      : '',
		renderer                   : 'legacy',
		lang                       : '',
		errors                     : [],
		currentEditorCursorPageNum : 1,
		themeBundle                : {},
		onPageChange               : ()=>{},
		...props
	};

	const pagesRef = useRef(null);
	const pagesViewportRef = useRef(null);

	const [visiblePages, setVisiblePages] = useState([]);
	const [centerPage, setCenterPage] = useState(1);
	const [headerState, setHeaderState] = useState(false);
	const [pageCount, setPageCount] = useState(1);
	const [paginationStatus, setPaginationStatus] = useState('');
	const automatic = props.automaticPagination !== false;

	const [state, setState] = useState({
		isMounted  : false,
		visibility : 'hidden'
	});

	const [displayOptions, setDisplayOptions] = useState({
		zoomLevel    : 100,
		spread       : 'single',
		startOnRight : true,
		pageShadows  : true,
		rowGap       : 5,
		columnGap    : 10,
	});

	//useEffect to store or gather toolbar state from storage
	useEffect(()=>{
		const toolbarState = JSON.parse(window.localStorage.getItem(TOOLBAR_STATE_KEY));
		toolbarState &&	setDisplayOptions(toolbarState);
	}, []);

	if(props.renderer == 'legacy') {
		rawPages = props.text.split(PAGEBREAK_REGEX_LEGACY);
	} else {
		// Normalize line endings so source offsets match the editor document (CodeMirror uses \n).
		rawPages = props.text.replace(/\r\n?/g, '\n').split(PAGEBREAK_REGEX_V3);
		rawPageOffsets = [];
		let runningOffset = 0;
		rawPages.forEach((page)=>{
			rawPageOffsets.push(runningOffset);
			runningOffset += page.length;
		});
	}

	const handlePageVisibilityChange = (pageNum, isVisible, isCenter, sourcePage = pageNum)=>{
		setVisiblePages((prev)=>{
			const updatedVisiblePages = new Set(prev);
			isVisible ? updatedVisiblePages.add(pageNum) : updatedVisiblePages.delete(pageNum);
			return [...updatedVisiblePages].sort((a, b)=>a - b);
		});

		if(isCenter) {
			setCenterPage(pageNum);
			props.onPageChange(pageNum, sourcePage);
		}
	};
	const handlePageCount = (count)=>{
		setPageCount(count);
		setVisiblePages((previous)=>previous.filter((page)=>page <= count));
		setCenterPage((previous)=>Math.min(previous, count));
		props.onPageCountChange?.(count);
	};

	const isInView = (index)=>{
		if(!state.isMounted)
			return false;

		if(index == props.currentEditorCursorPageNum - 1)	//Already rendered before this step
			return false;

		if(Math.abs(index - centerPage - 1) <= 3)
			return true;

		return false;
	};

	const renderDummyPage = (index)=><div className='phb page' id={`p${index + 1}`} key={index}>
		<i className='fas fa-spinner fa-spin' />
	</div>;

	const renderStyle = ()=>{
		const themeStyles = props.themeBundle?.joinedStyles ?? '<style>@import url("/themes/V3/Blank/style.css");</style>';
		const cleanStyle = safeHTML(`${themeStyles} \n\n <style> ${props.style} </style>`);
		return <div className='homebrewThemeStyles' style={{ display: 'none' }} dangerouslySetInnerHTML={{ __html: cleanStyle }} />;
	};

	const renderPage = (pageText, index)=>{

		let styles = {
			...(!displayOptions.pageShadows ? { boxShadow: 'none' } : {})
			// Add more conditions as needed
		};
		let classes    = 'page';
		let attributes = {};

		if(props.renderer == 'legacy') {
			pageText.replace(COLUMNBREAK_REGEX_LEGACY, '```\n````\n'); // Allow Legacy brews to use `\column(break)`
			const html = MarkdownLegacy.render(pageText);

			return <BrewPage className='page phb' index={index} key={index} contents={html} style={styles} onVisibilityChange={handlePageVisibilityChange} />;
		} else {
			let sourceOffset = rawPageOffsets[index] ?? 0;
			if(pageText.startsWith('\\page')) {
				const firstLineTokens  = hbfm.marked.lexer(pageText.split('\n', 1)[0])[0].tokens;
				const injectedTags = firstLineTokens?.find((obj)=>obj.injectedTags !== undefined)?.injectedTags;
				if(injectedTags) {
					styles     = { ...styles, ...injectedTags.styles };
					styles     = _.mapKeys(styles, (v, k)=>k.startsWith('--') ? k : _.camelCase(k)); // Convert CSS to camelCase for React
					classes    = [classes, injectedTags.classes].join(' ').trim();
					attributes = injectedTags.attributes;
					if(global.enablev4) {
						if(attributes && Object.hasOwn(attributes, 'hbtemplate')) {
							pageTemplates[index] = attributes['hbtemplate'];
						}
					}
				}
				if(global.enablev4) {
					// If we don't have a template for this page, look backwards until one is found or the first page.
					if(!pageTemplates[index]) {
						for (let i=index;i>=0; i--) {
							// If one is found, add the template attribute
							if(pageTemplates[i]) attributes['hbtemplate'] = pageTemplates[i];
						}
					}
				}
				sourceOffset += pageText.includes('\n') ? pageText.indexOf('\n') + 1 : pageText.length;
				pageText = pageText.includes('\n') ? pageText.substring(pageText.indexOf('\n') + 1) : ''; // Remove the \page line
			}

			// DO NOT REMOVE!!! REQUIRED FOR BACKWARDS COMPATIBILITY WITH NON-UPGRADABLE VERSIONS OF CHROME.
			if(!automatic) pageText += `\n\n&nbsp;\n\\column\n&nbsp;`; //Artificial column break at page end to emulate column-fill:auto (until `wide` is used, when column-fill:balance will reappear)

			if(automatic) {
				const chunks = splitIntoPaginationChunks(pageText, sourceOffset);
				const prefixKey = `${props.renderer}|${displayOptions.pageShadows}|${classes}|${JSON.stringify(styles)}|${JSON.stringify(attributes)}|`;
				const subChunks = chunks.map((chunk)=>{
					const cacheKey = `${prefixKey}${chunk.text}`;
					let entry = renderedPageCache.get(cacheKey);
					if(!entry) {
						const rawHtml = safeHTML(hbfm.render(markSourceBlocks(chunk.text, 0), 0));
						entry = {
							rawHtml,
							parsedBlocks    : null,
							lastRelOffset   : 0,
							lastShiftedHtml : rawHtml,
						};
						renderedPageCache.set(cacheKey, entry);
					}
					const relChunkOffset = chunk.offset - sourceOffset;
					let shiftedHtml;
					if(relChunkOffset === 0) {
						shiftedHtml = entry.rawHtml;
					} else if(entry.lastRelOffset === relChunkOffset) {
						shiftedHtml = entry.lastShiftedHtml;
					} else {
						shiftedHtml = entry.rawHtml.replace(/data-hb-src='(\d+)'/g, (_, n)=>`data-hb-src='${Number(n) + relChunkOffset}'`);
						entry.lastRelOffset = relChunkOffset;
						entry.lastShiftedHtml = shiftedHtml;
					}
					return {
						entry,
						offset      : chunk.offset,
						relOffset   : relChunkOffset,
						shiftedHtml,
					};
				});
				return {
					key        : index,
					className  : classes,
					index,
					baseOffset : sourceOffset,
					contents   : subChunks.length === 1 ? subChunks[0].shiftedHtml : subChunks.map((sc)=>sc.shiftedHtml).join('\n'),
					subChunks,
					style      : styles,
					attributes : { ...attributes, 'data-source-page': String(index + 1) },
				};
			}

			const html = hbfm.render(markSourceBlocks(pageText, sourceOffset), index);

			return <BrewPage className={classes} index={index} key={index} contents={html} style={styles} attributes={attributes} onVisibilityChange={handlePageVisibilityChange} />;
		}
	};

	const renderPages = ()=>{
		if(props.errors?.length)
			return renderedPages;
		if(automatic) {
			if(renderedPageCache.size > 600) renderedPageCache = new Map();
			return rawPages.map((page, index)=>renderPage(page, index));
		}

		if(rawPages.length != renderedPages.length) { // Re-render all pages when page count changes
			renderedPages.length = 0;
			pageTemplates.length = 0;
		}

		// Render currently-edited page first so cross-page effects (variables, links) can propagate out first
		if(rawPages.length > props.currentEditorCursorPageNum -1)
			renderedPages[props.currentEditorCursorPageNum - 1] = renderPage(rawPages[props.currentEditorCursorPageNum - 1], props.currentEditorCursorPageNum - 1);

		_.forEach(rawPages, (page, index)=>{
			if((isInView(index) || !renderedPages[index]) && typeof window !== 'undefined'){
				renderedPages[index] = renderPage(page, index); // Render any page not yet rendered, but only re-render those in PPR range
			}
		});
		return renderedPages;
	};

	const handleControlKeys = (e)=>{
		if(!(e.ctrlKey || e.metaKey)) return;
		const P_KEY = 80;
		if(e.keyCode == P_KEY && props.allowPrint) printCurrentBrew();
		if(e.keyCode == P_KEY) {
			e.stopPropagation();
			e.preventDefault();
		}
	};

	const scrollToHash = (hash)=>{
		if(!hash) return;

		const iframeDoc = document.getElementById('BrewRenderer').contentDocument;
		let anchor = iframeDoc.querySelector(hash);

		if(anchor) {
			anchor.scrollIntoView({ behavior: 'smooth' });
		} else {
			// Use MutationObserver to wait for the element if it's not immediately available
			new MutationObserver((mutations, obs)=>{
				anchor = iframeDoc.querySelector(hash);
				if(anchor) {
					anchor.scrollIntoView({ behavior: 'smooth' });
					obs.disconnect();
				}
			}).observe(iframeDoc, { childList: true, subtree: true });
		}
	};

	const frameDidMount = ()=>{	//This triggers when iFrame finishes internal "componentDidMount"
		scrollToHash(window.location.hash);

		window.addEventListener('hashchange', ()=>scrollToHash(window.location.hash));

		setTimeout(()=>{   //We still see a flicker where the style isn't applied yet, so wait 100ms before showing iFrame
			renderPages(); //Make sure page is renderable before showing
			setState((prevState)=>({
				...prevState,
				isMounted  : true,
				visibility : 'visible'
			}));
		}, 100);
	};

	const emitClick = ()=>{ // Allow clicks inside iFrame to interact with dropdowns, etc. from outside
		if(!window || !document) return;
		document.dispatchEvent(new MouseEvent('click'));
	};

	const handlePreviewLink = (event)=>{
		if(event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
		const link = event.target.closest('a[href]');
		const href = link?.getAttribute('href');
		if(!href || !href.startsWith('#') || href === '#') return;
		event.preventDefault();
		const pageNumber = /^#p(\d+)$/.exec(href);
		const title = link.closest('.toc') && link.children.length > 1 ? link.children[0].textContent.trim() : '';
		const doc = link.ownerDocument;
		const headings = title && pageNumber ? [...doc.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter((heading)=>{
			return !heading.closest('.toc') && heading.textContent.trim() === title;
		}) : [];
		headings.sort((first, second)=>{
			const distance = (heading)=>Math.abs(Number(heading.closest('.page')?.id.slice(1) || 0) - Number(pageNumber[1]));
			return distance(first) - distance(second);
		});
		const destination = headings[0]?.closest('.page')?.id ? `#${headings[0].closest('.page').id}` : href;
		if(window.location.hash !== destination) window.history.pushState(null, '', destination);
		if(headings.length) headings[0].scrollIntoView({ behavior: 'smooth', block: 'start' });
		else scrollToHash(href);
	};

	const handleDisplayOptionsChange = (newDisplayOptions)=>{
		setDisplayOptions(newDisplayOptions);
		localStorage.setItem(TOOLBAR_STATE_KEY, JSON.stringify(newDisplayOptions));
	};

	useEffect(()=>{
		const pages = pagesRef.current;
		const viewport = pagesViewportRef.current;
		if(!automatic || !pages || !viewport) return;
		const resize = ()=>{ viewport.style.height = `${pages.offsetHeight * displayOptions.zoomLevel / 100}px`; };
		const observer = new ResizeObserver(resize);
		observer.observe(pages);
		resize();
		return ()=>{
			observer.disconnect();
			viewport.style.height = '';
		};
	}, [automatic, displayOptions.zoomLevel, state.isMounted]);

	const pagesStyle = {
		...(automatic ? {
			width           : `${10000 / displayOptions.zoomLevel}%`,
			transform       : `scale(${displayOptions.zoomLevel / 100})`,
			transformOrigin : 'top left',
		} : { zoom: `${displayOptions.zoomLevel}%` }),
		columnGap : `${displayOptions.columnGap}px`,
		rowGap    : `${displayOptions.rowGap}px`
	};

	const renderedStyle = useMemo(()=>renderStyle(), [props.style, props.themeBundle]);
	renderedPages = useMemo(
		()=>renderPages(),
		automatic
			? [props.text, props.renderer, displayOptions.pageShadows]
			: [props.text, props.renderer, props.style, props.themeBundle, centerPage, displayOptions]
	);

	return (
		<>
			{/*render dummy page while iFrame is mounting.*/}
			{!state.isMounted
				? <div className='brewRenderer'>
					<div className='pages'>
						{renderDummyPage(1)}
					</div>
				</div>
				: null}

			<ErrorBar errors={props.errors} />
			{automatic && paginationStatus && <div className='paginationStatus' role='status' aria-live='polite'>{paginationStatus}</div>}
			<div className='popups'>
				<RenderWarnings />
				{!global.config?.fileMode && <NotificationPopup />}
			</div>

			<ToolBar displayOptions={displayOptions} onDisplayOptionsChange={handleDisplayOptionsChange} visiblePages={visiblePages.length > 0 ? visiblePages : [centerPage]} totalPages={automatic ? pageCount : rawPages.length} headerState={headerState} setHeaderState={setHeaderState}/>
			{global.config?.fileMode && <PreviewReader pagesRef={pagesRef} ready={state.isMounted} revision={`${props.text}\n${props.style}`} />}

			{/*render in iFrame so broken code doesn't crash the site.*/}
			<Frame id='BrewRenderer'  title='Rendered Brew Content' initialContent={global.config?.fileMode ? INITIAL_CONTENT.replace('<base target="_top">', `<base target="_top" href="${global.config.assetBase}">`) : INITIAL_CONTENT}
				style={{ width: '100%', height: '100%', visibility: state.visibility }}
				contentDidMount={frameDidMount}
				onClick={emitClick}
				sandbox='allow-same-origin allow-modals allow-top-navigation'
			>
				<div className='brewRenderer'
					onKeyDown={handleControlKeys}
					onClick={handlePreviewLink}
					tabIndex={-1}
				>

					{/* Apply CSS from Style tab and render pages from Markdown tab */}
					{state.isMounted
						&&
						<>
							{renderedStyle}
							<div className='pagesViewport' ref={pagesViewportRef}>
								<div className={`pages ${displayOptions.startOnRight ? 'recto' : 'verso'}	${displayOptions.spread}`} lang={`${props.lang || 'en'}`} style={pagesStyle} ref={pagesRef}>
									{automatic ? <AutomaticPages pages={renderedPages} css={`${props.themeBundle?.styles?.join('\n') || '@import url("/themes/V3/Blank/style.css");'}\n${props.style || ''}`} onPageCount={handlePageCount} onVisibilityChange={handlePageVisibilityChange} onStatus={setPaginationStatus} /> : renderedPages}
								</div>
							</div>
						</>
					}
				</div>
				{headerState ? <HeaderNav ref={pagesRef} /> : <></>}
				{props.onImageStyleChange && <ImageEditor onImageStyleChange={props.onImageStyleChange} onImageMove={props.onImageMove} onImageMask={props.onImageMask} />}
			</Frame>
		</>
	);
};

export default BrewRenderer;
