import React, { useEffect, useEffectEvent, useRef, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import safeHTML from './safeHTML.js';
import { paginateAutomatically } from './automaticPagination.js';
import pagedScriptUrl from '../../../node_modules/pagedjs/dist/paged.js?url';
import coreStyles from '@sharedStyles/core.less?inline';

const OUTPUT_CSS = `
.automaticPages { display: contents !important; }
.automaticPages > .pagedjs_page.page { padding: 0 !important; columns: auto !important; contain: none !important; content-visibility: visible !important; overflow: hidden; margin: 0 auto 30px; box-shadow: 1px 4px 14px #000; }
.automaticPages .hb-auto-source { width: auto !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; columns: auto !important; contain: none !important; content-visibility: visible !important; overflow: visible !important; background: none !important; box-shadow: none !important; }
.automaticPages .hb-auto-source::before, .automaticPages .hb-auto-source::after { display: none !important; }
.automaticPages .hb-auto-source > .columnWrapper { display: contents; }
.automaticPages .hb-auto-source .block:not(.banner, .watermark) { display: block !important; }
.automaticPages .hb-auto-source .columnSplit { display: block !important; margin: 0 !important; height: 0 !important; break-after: column !important; -webkit-column-break-after: always !important; -moz-column-break-after: always !important; }
.automaticPages .hb-auto-source .columnSplit[data-column-split-suppressed="true"] { display: none !important; break-after: auto !important; -webkit-column-break-after: auto !important; -moz-column-break-after: auto !important; }
.automaticPages .pagedjs_pagebox > .pagedjs_area > .pagedjs_page_content,
.automaticPages .pagedjs_page_content { height: 100%; position: static !important; }
.automaticPages .pagedjs_pagebox > .pagedjs_area > .pagedjs_page_content:has(.bottomArtwork, .topArtwork),
.automaticPages .pagedjs_page_content:has(.bottomArtwork, .topArtwork) { position: relative !important; }
.automaticPages .pagedjs_page_content:has(.frontCover, .insideCover, .backCover, .partCover),
.automaticPages .page:has(.frontCover, .insideCover, .backCover, .partCover) .pagedjs_page_content { columns: 1 !important; }
.automaticPages .page:has(.partCover) { --pagedjs-margin-top: 0px !important; }
.automaticPages .page:has(.backCover) { --pagedjs-margin-top: 2.25cm !important; --pagedjs-margin-right: 1.3cm !important; --pagedjs-margin-bottom: 2cm !important; --pagedjs-margin-left: 1.3cm !important; }
.automaticPages .page:has(.backCover) .hb-auto-source > .columnWrapper { display: block !important; width: 7.6cm !important; }
.facing.recto .automaticPages > .page:first-child { grid-column-start: 2; }
.facing .automaticPages > .page, .flow .automaticPages > .page { margin-left: 0; margin-right: 0; }
@media print { .automaticPages > .pagedjs_page.page { margin: 0 !important; box-shadow: none !important; break-after: page; } .automaticPages > .pagedjs_page:last-child { break-after: auto; } }
`;

const postProcessSourceChunk = (doc, rawPages, fallbackSourcePage)=>{
	const holder = doc.createElement('div');
	holder.innerHTML = safeHTML(rawPages.join(''));
	holder.querySelectorAll('.hb-auto-source').forEach((source)=>source.classList.remove('page'));
	return [...holder.children].map((page)=>{
		const source = page.querySelector('.hb-auto-source');
		page.classList.add('page');
		if(source) {
			page.classList.add(...[...source.classList].filter((name)=>!['page', 'hb-auto-source'].includes(name)));
			page.dataset.sourcePage = source.dataset.sourcePage || fallbackSourcePage;
		} else if(fallbackSourcePage) {
			page.dataset.sourcePage = fallbackSourcePage;
		}
		return page;
	});
};

const TRANSIENT_PAGED_ATTRS = [
	'data-ref',
	'data-split-to',
	'data-split-original',
	'data-last-split-element',
	'data-align-last-split-element',
	'data-following',
	'data-nth-of-type',
	'data-break-before',
	'data-break-after',
	'data-previous-break-after',
	'data-hb-src',
	'data-hb-rel',
	'data-hb-block',
	'data-hb-meta',
];

const parseHtmlIntoBlocks = (doc, rawHtml)=>{
	const holder = doc.createElement('div');
	holder.innerHTML = rawHtml || '';
	holder.querySelectorAll('.hbSourceMarker').forEach((marker)=>{
		const next = marker.nextElementSibling;
		if(next && !next.classList.contains('hbSourceMarker') && !next.classList.contains('columnSplit')) {
			next.dataset.hbSrc = marker.dataset.hbSrc;
			if(marker.dataset.hbRel) next.dataset.hbRel = marker.dataset.hbRel;
		}
		marker.remove();
	});
	for (const node of [...holder.childNodes]) {
		if(node.nodeType === 3 && node.textContent.trim()) {
			const span = doc.createElement('span');
			holder.replaceChild(span, node);
			span.appendChild(node);
		}
	}
	return [...holder.children].map((el)=>{
		const chunkRelOffset = el.dataset.hbSrc !== undefined ? Number(el.dataset.hbSrc) : null;
		el.removeAttribute('data-hb-src');
		el.removeAttribute('data-hb-rel');
		el.removeAttribute('data-hb-block');
		el.removeAttribute('data-hb-meta');
		const sig = el.outerHTML;
		el.setAttribute('data-hb-meta', '');
		const templateHTML = el.outerHTML;
		return {
			sig,
			templateHTML,
			tagName        : el.tagName,
			className      : el.className || '',
			innerHTML      : el.innerHTML,
			chunkRelOffset,
			isHeading      : /^H[1-6]$/.test(el.tagName),
			isColSplit     : el.classList.contains('columnSplit'),
			isArtwork      : el.matches('.bottomArtwork, .topArtwork'),
		};
	});
};

const renderBlockHTML = (block, blockIdx, baseOffset)=>{
	const attrs = block.relOffset !== null && block.relOffset !== undefined
		? `data-hb-block="${blockIdx}" data-hb-rel="${block.relOffset}" data-hb-src="${baseOffset + block.relOffset}"`
		: `data-hb-block="${blockIdx}"`;
	return block.templateHTML.replace('data-hb-meta=""', attrs);
};

const extractCarryInfo = (firstEl, relOffset)=>{
	const clone = firstEl.cloneNode(true);
	const cleanEl = (el)=>{
		for (const attr of TRANSIENT_PAGED_ATTRS) el.removeAttribute(attr);
	};
	cleanEl(clone);
	clone.querySelectorAll('*').forEach(cleanEl);
	clone.setAttribute('data-split-from', 'true');
	const carrySig = clone.outerHTML;
	clone.setAttribute('data-hb-meta', '');
	const carryTemplate = clone.outerHTML;
	return {
		carrySig,
		carryTemplate,
		carryRelOffset : relOffset,
	};
};

const renderCarryHTML = (carry, baseOffset)=>{
	const attrs = carry.carryRelOffset !== null && carry.carryRelOffset !== undefined
		? `data-hb-block="${carry.carryBlock}" data-hb-rel="${carry.carryRelOffset}" data-hb-src="${baseOffset + carry.carryRelOffset}"`
		: `data-hb-block="${carry.carryBlock}"`;
	return carry.carryTemplate.replace('data-hb-meta=""', attrs);
};

const buildSectionPlan = (doc, pageItem, fallbackIndex)=>{
	const div = doc.createElement('div');
	div.className = `${pageItem.className || 'page'} hb-auto-source`;
	div.dataset.index = String(pageItem.index ?? fallbackIndex);
	if(pageItem.style) {
		for (const [k, v] of Object.entries(pageItem.style)) {
			if(k.startsWith('--')) div.style.setProperty(k, v);
			else div.style[k] = v;
		}
	}
	if(pageItem.attributes) {
		for (const [k, v] of Object.entries(pageItem.attributes)) {
			if(v !== undefined && v !== null) div.setAttribute(k, String(v));
		}
	}
	if(!div.dataset.sourcePage) div.dataset.sourcePage = String((pageItem.index ?? fallbackIndex) + 1);
	const wrapper = doc.createElement('div');
	wrapper.className = 'columnWrapper';
	div.appendChild(wrapper);
	const emptyShellHTML = div.outerHTML;
	const splitToken = '<div class="columnWrapper"></div>';
	const splitIdx = emptyShellHTML.indexOf(splitToken);
	const shellOpen = `${emptyShellHTML.slice(0, splitIdx)}<div class="columnWrapper">`;
	const shellClose = `</div>${emptyShellHTML.slice(splitIdx + splitToken.length)}`;

	const blocks = [];
	if(Array.isArray(pageItem.subChunks) && pageItem.subChunks.length > 0) {
		for (const sc of pageItem.subChunks) {
			if(!sc.entry.parsedBlocks) {
				sc.entry.parsedBlocks = parseHtmlIntoBlocks(doc, sc.entry.rawHtml);
			}
			for (const tb of sc.entry.parsedBlocks) {
				blocks.push({
					...tb,
					relOffset : tb.chunkRelOffset !== null ? sc.relOffset + tb.chunkRelOffset : null,
				});
			}
		}
	} else {
		const parsed = parseHtmlIntoBlocks(doc, pageItem.contents || '');
		for (const tb of parsed) {
			blocks.push({
				...tb,
				relOffset : tb.chunkRelOffset,
			});
		}
	}

	const artworkBlocks = blocks.filter((b)=>b.isArtwork);
	return {
		source        : div,
		sourcePage    : div.dataset.sourcePage,
		shellKey      : emptyShellHTML,
		shellOpen,
		shellClose,
		blocks,
		artworkBlocks,
		baseOffset    : pageItem.baseOffset || 0,
	};
};

const syncNodeBlockMeta = (pageNode, blocks, baseOffset, blockShift = 0)=>{
	const wrapper = pageNode.querySelector('.columnWrapper');
	if(!wrapper) return;
	for (const el of wrapper.children) {
		if(el.dataset.hbBlock === undefined) continue;
		const newB = Number(el.dataset.hbBlock) + blockShift;
		if(blockShift !== 0) el.dataset.hbBlock = String(newB);
		const blk = blocks[newB];
		if(blk && blk.relOffset !== null && blk.relOffset !== undefined) {
			const relStr = String(blk.relOffset);
			const srcStr = String(baseOffset + blk.relOffset);
			if(el.dataset.hbRel !== relStr) el.dataset.hbRel = relStr;
			if(el.dataset.hbSrc !== srcStr) el.dataset.hbSrc = srcStr;
		}
	}
};

const copyBlockMetaBetweenNodes = (srcPageNode, dstPageNode)=>{
	const srcWrap = srcPageNode.querySelector('.columnWrapper');
	const dstWrap = dstPageNode.querySelector('.columnWrapper');
	if(!srcWrap || !dstWrap) return;
	const srcChildren = srcWrap.children;
	const dstChildren = dstWrap.children;
	const len = Math.min(srcChildren.length, dstChildren.length);
	for (let i = 0; i < len; i++) {
		const s = srcChildren[i];
		const d = dstChildren[i];
		if(s.dataset.hbBlock !== undefined && d.dataset.hbBlock !== s.dataset.hbBlock) {
			d.dataset.hbBlock = s.dataset.hbBlock;
		}
		if(s.dataset.hbRel !== undefined && d.dataset.hbRel !== s.dataset.hbRel) {
			d.dataset.hbRel = s.dataset.hbRel;
		}
		if(s.dataset.hbSrc !== undefined && d.dataset.hbSrc !== s.dataset.hbSrc) {
			d.dataset.hbSrc = s.dataset.hbSrc;
		}
	}
};

const inspectPageStart = (pageNode, prevPageNode, blocks)=>{
	const wrapper = pageNode.querySelector('.columnWrapper');
	if(!wrapper) {
		return { startBlock: 0, isCleanStart: true, carryBlock: -1, carrySig: '', carryTemplate: '', carryRelOffset: null };
	}
	let firstEl = null;
	for (const child of wrapper.children) {
		if(child.dataset.hbBlock !== undefined && !child.matches('.bottomArtwork, .topArtwork')) {
			firstEl = child;
			break;
		}
	}
	if(!firstEl) {
		return { startBlock: 0, isCleanStart: true, carryBlock: -1, carrySig: '', carryTemplate: '', carryRelOffset: null };
	}
	const b = Number(firstEl.dataset.hbBlock);
	const prevHasBlock = Boolean(prevPageNode?.querySelector(`[data-hb-block="${b}"]`));
	const hasSplitFrom = Boolean(firstEl.dataset.splitFrom || firstEl.querySelector('[data-split-from]'));
	const isCleanStart = !prevHasBlock && !hasSplitFrom;
	if(isCleanStart) {
		return {
			startBlock     : b,
			isCleanStart   : true,
			carryBlock     : -1,
			carrySig       : '',
			carryTemplate  : '',
			carryRelOffset : null,
		};
	}
	const carryInfo = extractCarryInfo(firstEl, blocks[b]?.relOffset ?? null);
	return {
		startBlock   : b + 1,
		isCleanStart : false,
		carryBlock   : b,
		...carryInfo,
	};
};

const AutomaticPages = ({ pages, css, onPageCount, onVisibilityChange, onStatus })=>{
	const host = useRef(null);
	const pending = useRef(Promise.resolve());
	const failure = useRef(null);
	const sectionCacheRef = useRef({ contextKey: '', sections: [] });
	const geometryCacheRef = useRef({ cssKey: '', geometry: null });
	const [outputStyles, setOutputStyles] = useState('');
	const [pageVersion, setPageVersion] = useState(0);
	const isDescriptorList = Array.isArray(pages) && pages.length > 0 && !React.isValidElement(pages[0]) && typeof pages[0]?.contents === 'string';
	const html = isDescriptorList ? '' : renderToStaticMarkup(<>{pages}</>);
	const reportCount = useEffectEvent(onPageCount);
	const reportVisibility = useEffectEvent(onVisibilityChange);
	const reportStatus = useEffectEvent(onStatus);

	useEffect(()=>{
		const target = host.current;
		if(!target) return;
		const doc = target.ownerDocument;
		let controller;
		let timer;
		let disposed = false;
		let finish;

		let preparedPlans = null;
		const getSectionPlans = ()=>{
			if(preparedPlans) return preparedPlans;
			if(isDescriptorList) {
				preparedPlans = pages.map((item, idx)=>buildSectionPlan(doc, item, idx));
			} else {
				const template = doc.createElement('template');
				template.innerHTML = safeHTML(html);
				const sources = [...template.content.querySelectorAll('.page')];
				preparedPlans = sources.map((source, index)=>{
					const wrapper = source.querySelector('.columnWrapper');
					const contents = wrapper ? wrapper.innerHTML : source.innerHTML;
					const attrs = {};
					for (const attr of source.attributes) {
						if(attr.name !== 'class' && attr.name !== 'style' && attr.name !== 'id') {
							attrs[attr.name] = attr.value;
						}
					}
					return buildSectionPlan(doc, {
						className  : [...source.classList].filter((c)=>c !== 'hb-auto-source').join(' ') || 'page',
						index,
						baseOffset : 0,
						contents,
						attributes : { ...attrs, 'data-source-page': source.dataset.sourcePage || String(index + 1) },
					}, index);
				});
			}
			return preparedPlans;
		};

		// Synchronous in-place DOM patching for immediate (<10ms) feedback while typing in the editor
		if(isDescriptorList && sectionCacheRef.current.sections.length === pages.length && target.children.length > 0) {
			const plans = getSectionPlans();
			const cachedSections = sectionCacheRef.current.sections;
			for (let secIdx = 0; secIdx < plans.length; secIdx++) {
				const prevSec = cachedSections[secIdx];
				const plan = plans[secIdx];
				if(!prevSec || prevSec.blocks.length !== plan.blocks.length) continue;
				const changedBlocks = [];
				for (let b = 0; b < plan.blocks.length; b++) {
					if(prevSec.blocks[b].sig !== plan.blocks[b].sig) {
						changedBlocks.push(b);
						if(changedBlocks.length > 4) break;
					}
				}
				if(changedBlocks.length >= 1 && changedBlocks.length <= 4) {
					for (const b of changedBlocks) {
						const oldB = prevSec.blocks[b];
						const newB = plan.blocks[b];
						if(oldB.tagName !== newB.tagName || oldB.className !== newB.className) continue;
						const matches = [];
						for (const domPage of target.children) {
							if(domPage.__hbSecIdx !== secIdx) continue;
							const el = domPage.querySelector(`.columnWrapper > [data-hb-block="${b}"]`);
							if(el) matches.push({ domPage, el });
						}
						if(matches.length === 1 && !matches[0].el.dataset.splitFrom && !matches[0].el.dataset.splitTo) {
							matches[0].el.innerHTML = newB.innerHTML;
							if(newB.relOffset !== null && newB.relOffset !== undefined) {
								matches[0].el.dataset.hbRel = String(newB.relOffset);
								matches[0].el.dataset.hbSrc = String(plan.baseOffset + newB.relOffset);
							}
							matches[0].domPage.__hbLivePatched = true;
						}
					}
				}
			}
		}

		const syncRenderedDOM = (desiredPages)=>{
			const existing = [...target.children];
			for (let i = 0; i < desiredPages.length; i++) {
				const want = desiredPages[i];
				const pageNum = String(i + 1);
				let domPage = existing[i];
				if(!domPage || domPage.__hbPageEntry !== want.pageEntry || domPage.__hbLivePatched) {
					domPage = want.pageEntry.node.cloneNode(true);
					domPage.__hbPageEntry = want.pageEntry;
					domPage.__hbSecIdx = want.secIdx;
					domPage.__hbMetaVersion = want.pageEntry.metaVersion || 0;
					domPage.__hbLivePatched = false;
					if(existing[i]) target.replaceChild(domPage, existing[i]);
					else target.appendChild(domPage);
				} else {
					domPage.__hbSecIdx = want.secIdx;
					const wantMeta = want.pageEntry.metaVersion || 0;
					if(domPage.__hbMetaVersion !== wantMeta) {
						copyBlockMetaBetweenNodes(want.pageEntry.node, domPage);
						domPage.__hbMetaVersion = wantMeta;
					}
				}
				if(domPage.id !== `p${pageNum}`) domPage.id = `p${pageNum}`;
				domPage.style.setProperty('--pagedjs-counter-page', pageNum);
				domPage.style.setProperty('--pagedjs-counter-page-numbers', pageNum);
			}
			while (target.children.length > desiredPages.length) {
				target.lastElementChild.remove();
			}
		};

		const schedule = (invalidateCache = false)=>{
			clearTimeout(timer);
			controller?.abort();
			finish?.();
			if(invalidateCache) {
				sectionCacheRef.current = { contextKey: '', sections: [] };
				geometryCacheRef.current = { cssKey: '', geometry: null };
				preparedPlans = null;
			}
			const hasWarmCache = sectionCacheRef.current.sections.length > 0;
			const delay = hasWarmCache ? 45 : 80;
			pending.current = new Promise((resolve)=>{ finish = resolve; });
			failure.current = null;
			timer = setTimeout(async ()=>{
				controller = new AbortController();
				const signal = controller.signal;
				const complete = finish;
				try {
					const sectionPlans = getSectionPlans();
					if(!sectionPlans.length) {
						target.replaceChildren();
						reportCount(0);
						reportStatus('');
						return;
					}
					const geomCssKey = `${css}|${sectionPlans[0].source.className}|${target.parentElement?.style?.zoom || ''}`;
					let geometry = geometryCacheRef.current.cssKey === geomCssKey ? geometryCacheRef.current.geometry : null;
					if(!geometry) {
						const probe = sectionPlans[0].source.cloneNode(false);
						probe.removeAttribute('id');
						probe.classList.remove('hb-auto-source');
						probe.classList.add('page');
						probe.style.visibility = 'hidden';
						probe.style.position = 'absolute';
						target.parentElement.appendChild(probe);
						const style = doc.defaultView.getComputedStyle(probe);
						const zoomStyle = target.parentElement ? doc.defaultView.getComputedStyle(target.parentElement).zoom : '1';
						geometry = {
							width   : parseFloat(style.width),
							height  : parseFloat(style.height),
							padding : `${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`,
							columns : style.columnCount === 'auto' ? '2' : style.columnCount,
							gap     : style.columnGap === 'normal' ? '0.9cm' : style.columnGap,
							zoom    : zoomStyle && zoomStyle !== 'normal' ? zoomStyle : '1',
						};
						probe.remove();
						geometryCacheRef.current = { cssKey: geomCssKey, geometry };
					}
					const contextKey = `${css}|${geometry.width}|${geometry.height}|${geometry.padding}|${geometry.columns}|${geometry.gap}`;
					if(sectionCacheRef.current.contextKey !== contextKey) {
						sectionCacheRef.current = { contextKey, sections: [] };
					}
					const prevSections = sectionCacheRef.current.sections;
					const nextSections = new Array(sectionPlans.length);
					let baseStylesText = sectionCacheRef.current.baseStylesText || '';

					const publishAvailable = ()=>{
						const desiredPages = [];
						for (let s = 0; s < nextSections.length; s++) {
							const sec = nextSections[s] || prevSections[s];
							if(!sec?.pages) continue;
							for (const pageEntry of sec.pages) {
								desiredPages.push({ secIdx: s, pageEntry });
							}
						}
						if(baseStylesText.trim()) setOutputStyles((prev)=>prev === baseStylesText ? prev : baseStylesText);
						syncRenderedDOM(desiredPages);
						setPageVersion((v)=>v + 1);
						reportCount(desiredPages.length);
					};

					let lastPublishTime = performance.now();

					for (let secIdx = 0; secIdx < sectionPlans.length; secIdx++) {
						const plan = sectionPlans[secIdx];
						const prevSec = prevSections[secIdx]?.shellKey === plan.shellKey ? prevSections[secIdx] : null;
						const newBlocks = plan.blocks;
						const B = newBlocks.length;

						if(B === 0) {
							if(prevSec && prevSec.blocks.length === 0 && prevSec.pages.length > 0) {
								nextSections[secIdx] = prevSec;
								continue;
							}
							const emptyHTML = `${plan.shellOpen}${plan.shellClose}`;
							const result = await paginateAutomatically({
								html       : emptyHTML,
								css,
								baseStyles : coreStyles,
								geometry,
								baseUrl    : doc.baseURI,
								engineUrl  : pagedScriptUrl,
								signal,
							});
							if(disposed || signal.aborted) return;
							if(!baseStylesText && (result.baseStylesText || result.styles)) {
								baseStylesText = result.baseStylesText ?? result.styles ?? '';
							}
							const nodes = postProcessSourceChunk(doc, result.pages, plan.sourcePage);
							nextSections[secIdx] = {
								shellKey   : plan.shellKey,
								blocks     : newBlocks,
								baseOffset : plan.baseOffset,
								pages      : nodes.map((node)=>({
									node,
									startBlock     : 0,
									endBlock       : 0,
									isCleanStart   : true,
									carryBlock     : -1,
									carrySig       : '',
									carryTemplate  : '',
									carryRelOffset : null,
									metaVersion    : 0,
								})),
							};
							continue;
						}

						const oldBlocks = prevSec ? prevSec.blocks : [];
						let firstDiff = 0;
						const minLen = Math.min(oldBlocks.length, B);
						while (firstDiff < minLen && oldBlocks[firstDiff].sig === newBlocks[firstDiff].sig) {
							firstDiff++;
						}

						if(prevSec && firstDiff === oldBlocks.length && oldBlocks.length === B && prevSec.pages.length > 0) {
							let offsetsChanged = prevSec.baseOffset !== plan.baseOffset;
							if(!offsetsChanged) {
								for (let i = 0; i < B; i++) {
									if(oldBlocks[i].relOffset !== newBlocks[i].relOffset) {
										offsetsChanged = true;
										break;
									}
								}
							}
							if(offsetsChanged) {
								for (const pEntry of prevSec.pages) {
									syncNodeBlockMeta(pEntry.node, newBlocks, plan.baseOffset, 0);
									pEntry.metaVersion = (pEntry.metaVersion || 0) + 1;
								}
							}
							nextSections[secIdx] = {
								shellKey   : plan.shellKey,
								blocks     : newBlocks,
								baseOffset : plan.baseOffset,
								pages      : prevSec.pages,
							};
							continue;
						}

						let lastDiffOld = oldBlocks.length - 1;
						let lastDiffNew = B - 1;
						while (lastDiffOld >= firstDiff && lastDiffNew >= firstDiff && oldBlocks[lastDiffOld].sig === newBlocks[lastDiffNew].sig) {
							lastDiffOld--;
							lastDiffNew--;
						}
						const blockDelta = B - oldBlocks.length;

						let startPageIdx = 0;
						if(prevSec && prevSec.pages.length > 0) {
							for (let p = 0; p < prevSec.pages.length; p++) {
								const earliest = prevSec.pages[p].isCleanStart ? prevSec.pages[p].startBlock : prevSec.pages[p].carryBlock;
								if(earliest <= firstDiff) startPageIdx = p;
								else break;
							}
							const startEarliest = prevSec.pages[startPageIdx].isCleanStart
								? prevSec.pages[startPageIdx].startBlock
								: prevSec.pages[startPageIdx].carryBlock;
							if(firstDiff <= startEarliest && startPageIdx > 0) {
								startPageIdx--;
							}
							while (startPageIdx > 0 && !prevSec.pages[startPageIdx].isCleanStart) {
								startPageIdx--;
							}
						}

						const keptPrefix = prevSec ? prevSec.pages.slice(0, startPageIdx) : [];
						if(keptPrefix.length > 0 && prevSec.baseOffset !== plan.baseOffset) {
							for (const pEntry of keptPrefix) {
								syncNodeBlockMeta(pEntry.node, newBlocks, plan.baseOffset, 0);
								pEntry.metaVersion = (pEntry.metaVersion || 0) + 1;
							}
						}

						const builtPages = [...keptPrefix];
						let curBlock = keptPrefix.length > 0 ? prevSec.pages[startPageIdx].startBlock : 0;
						let curCarry = null;
						let isFirstWindow = true;

						nextSections[secIdx] = {
							shellKey   : plan.shellKey,
							blocks     : newBlocks,
							baseOffset : plan.baseOffset,
							pages      : prevSec ? [...keptPrefix, ...prevSec.pages.slice(startPageIdx)] : builtPages,
						};

						while (curBlock < B || curCarry) {
							let targetEnd;
							if(prevSec && isFirstWindow && lastDiffNew - curBlock <= 100) {
								targetEnd = Math.min(B, Math.max(curBlock + 60, lastDiffNew + 45));
							} else if(!prevSec && builtPages.length === 0) {
								targetEnd = Math.min(B, curBlock + 75);
							} else {
								targetEnd = Math.min(B, curBlock + 135);
							}
							isFirstWindow = false;

							let rawNodes = [];
							let endBlock = targetEnd;
							while (true) {
								while (endBlock < B && (newBlocks[endBlock - 1].isHeading || newBlocks[endBlock - 1].isColSplit)) {
									endBlock++;
								}
								const windowParts = [];
								if(plan.artworkBlocks.length > 0) {
									for (const art of plan.artworkBlocks) {
										const artIdx = newBlocks.indexOf(art);
										if(artIdx < curBlock || artIdx >= endBlock) {
											windowParts.push(renderBlockHTML(art, artIdx, plan.baseOffset));
										}
									}
								}
								if(curCarry) {
									windowParts.push(renderCarryHTML(curCarry, plan.baseOffset));
								}
								for (let b = curBlock; b < endBlock; b++) {
									windowParts.push(renderBlockHTML(newBlocks[b], b, plan.baseOffset));
								}
								const windowHTML = `${plan.shellOpen}${windowParts.join('\n')}${plan.shellClose}`;
								const result = await paginateAutomatically({
									html       : windowHTML,
									css,
									baseStyles : coreStyles,
									geometry,
									baseUrl    : doc.baseURI,
									engineUrl  : pagedScriptUrl,
									signal,
								});
								if(disposed || signal.aborted) return;
								if(!baseStylesText && (result.baseStylesText || result.styles)) {
									baseStylesText = result.baseStylesText ?? result.styles ?? '';
								}
								rawNodes = postProcessSourceChunk(doc, result.pages, plan.sourcePage);
								if(rawNodes.length <= 1 && endBlock < B) {
									endBlock = Math.min(B, endBlock + 100);
									continue;
								}
								break;
							}

							const m = rawNodes.length;
							const pageStates = new Array(m);
							pageStates[0] = curCarry
								? {
									startBlock     : curBlock,
									isCleanStart   : false,
									carryBlock     : curCarry.carryBlock,
									carrySig       : curCarry.carrySig,
									carryTemplate  : curCarry.carryTemplate,
									carryRelOffset : curCarry.carryRelOffset,
								}
								: {
									startBlock     : curBlock,
									isCleanStart   : true,
									carryBlock     : -1,
									carrySig       : '',
									carryTemplate  : '',
									carryRelOffset : null,
								};
							for (let j = 1; j < m; j++) {
								pageStates[j] = inspectPageStart(rawNodes[j], rawNodes[j - 1], newBlocks);
							}

							let alignedAtWindowIdx = -1;
							let alignedCacheIdx = -1;
							if(prevSec && prevSec.pages.length > 0) {
								for (let j = 1; j < m; j++) {
									const st = pageStates[j];
									const earliestNew = st.isCleanStart ? st.startBlock : st.carryBlock;
									if(earliestNew <= lastDiffNew) continue;
									const oldStartTarget = st.startBlock - blockDelta;
									for (let cIdx = startPageIdx; cIdx < prevSec.pages.length; cIdx++) {
										const cachedPage = prevSec.pages[cIdx];
										if(cachedPage.startBlock < oldStartTarget) continue;
										if(cachedPage.startBlock > oldStartTarget) break;
										if(st.isCleanStart && cachedPage.isCleanStart) {
											alignedAtWindowIdx = j;
											alignedCacheIdx = cIdx;
											break;
										}
										if(!st.isCleanStart && !cachedPage.isCleanStart && cachedPage.carrySig === st.carrySig) {
											alignedAtWindowIdx = j;
											alignedCacheIdx = cIdx;
											break;
										}
									}
									if(alignedAtWindowIdx !== -1) break;
								}
							}

							if(alignedAtWindowIdx !== -1) {
								for (let j = 0; j < alignedAtWindowIdx; j++) {
									builtPages.push({
										node      : rawNodes[j],
										...pageStates[j],
										endBlock  : pageStates[j + 1].startBlock,
										metaVersion : 0,
									});
								}
								const tailPages = prevSec.pages.slice(alignedCacheIdx);
								for (const pEntry of tailPages) {
									syncNodeBlockMeta(pEntry.node, newBlocks, plan.baseOffset, blockDelta);
									pEntry.startBlock += blockDelta;
									pEntry.endBlock += blockDelta;
									if(pEntry.carryBlock >= 0) {
										pEntry.carryBlock += blockDelta;
										pEntry.carryRelOffset = newBlocks[pEntry.carryBlock]?.relOffset ?? null;
									}
									pEntry.metaVersion = (pEntry.metaVersion || 0) + 1;
									builtPages.push(pEntry);
								}
								nextSections[secIdx].pages = builtPages;
								break;
							}

							if(endBlock >= B) {
								for (let j = 0; j < m; j++) {
									builtPages.push({
										node      : rawNodes[j],
										...pageStates[j],
										endBlock  : j + 1 < m ? pageStates[j + 1].startBlock : B,
										metaVersion : 0,
									});
								}
								nextSections[secIdx].pages = builtPages;
								break;
							}

							let splitAt = -1;
							const minCleanSearch = Math.max(1, m - 3);
							for (let j = m - 1; j >= minCleanSearch; j--) {
								if(pageStates[j].isCleanStart && pageStates[j].startBlock > curBlock) {
									splitAt = j;
									break;
								}
							}
							if(splitAt === -1) {
								splitAt = m - 1;
							}

							for (let j = 0; j < splitAt; j++) {
								builtPages.push({
									node      : rawNodes[j],
									...pageStates[j],
									endBlock  : pageStates[j + 1].startBlock,
									metaVersion : 0,
								});
							}

							const nextState = pageStates[splitAt];
							if(nextState.startBlock < curBlock || (nextState.startBlock === curBlock && Boolean(!nextState.isCleanStart) === Boolean(curCarry))) {
								for (let j = splitAt; j < m; j++) {
									builtPages.push({
										node      : rawNodes[j],
										...pageStates[j],
										endBlock  : j + 1 < m ? pageStates[j + 1].startBlock : endBlock,
										metaVersion : 0,
									});
								}
								curBlock = endBlock;
								curCarry = null;
							} else {
								curBlock = nextState.startBlock;
								curCarry = nextState.isCleanStart ? null : nextState;
							}

							nextSections[secIdx].pages = builtPages;
							sectionCacheRef.current = {
								contextKey,
								baseStylesText,
								sections : nextSections.map((sec, idx)=>{
									if(idx === secIdx && curBlock < B) {
										return {
											...sec,
											blocks : newBlocks.slice(0, curBlock),
											pages  : builtPages,
										};
									}
									return sec || prevSections[idx];
								}),
							};
							const now = performance.now();
							if(now - lastPublishTime >= 280) {
								publishAvailable();
								const pct = Math.min(99, Math.round((curBlock / B) * 100));
								reportStatus(`Paginating (${pct}%)...`);
								lastPublishTime = now;
							}
						}
						sectionCacheRef.current = {
							contextKey,
							baseStylesText,
							sections : nextSections.map((sec, idx)=>sec || prevSections[idx]),
						};
					}

					sectionCacheRef.current = {
						contextKey,
						baseStylesText,
						sections : nextSections,
					};
					publishAvailable();
					reportStatus('');
				} catch (error) {
					if(!disposed && error.name !== 'AbortError') {
						failure.current = error;
						reportStatus(`Pagination failed: ${error.message}`);
					}
				} finally {
					complete();
				}
			}, delay);
		};
		const onStylesLoaded = (event)=>{
			if(event.target.closest?.('.homebrewThemeStyles')) schedule(true);
		};
		const onFontsLoaded = ()=>{
			if(sectionCacheRef.current.sections.length === 0) schedule(true);
		};
		const preparePrint = (event)=>event.detail?.waitUntil((async ()=>{
			let job;
			do {
				job = pending.current;
				await job;
			} while (job !== pending.current);
			if(failure.current) throw failure.current;
		})());
		schedule(false);
		doc.fonts.addEventListener('loadingdone', onFontsLoaded);
		doc.addEventListener('load', onStylesLoaded, true);
		document.addEventListener('print:startprep', preparePrint);
		return ()=>{
			disposed = true;
			clearTimeout(timer);
			controller?.abort();
			finish?.();
			doc.fonts.removeEventListener('loadingdone', onFontsLoaded);
			doc.removeEventListener('load', onStylesLoaded, true);
			document.removeEventListener('print:startprep', preparePrint);
		};
	}, [pages, html, css]);

	useEffect(()=>{
		const target = host.current;
		if(!target || !target.children.length) return;
		const observer = new IntersectionObserver((entries)=>{
			entries.forEach((entry)=>reportVisibility(Number(entry.target.id.slice(1)), entry.isIntersecting, false));
			const visible = entries.filter((entry)=>entry.isIntersecting).sort((left, right)=>right.intersectionRatio - left.intersectionRatio);
			if(visible.length) reportVisibility(Number(visible[0].target.id.slice(1)), true, true, Number(visible[0].target.dataset.sourcePage));
		}, { threshold: [0, .3, .6] });
		[...target.children].forEach((page)=>observer.observe(page));
		return ()=>observer.disconnect();
	}, [pageVersion]);

	return <>
		<style>{outputStyles}{OUTPUT_CSS}</style>
		<div className='automaticPages' ref={host} />
	</>;
};

export default AutomaticPages;