export function bottomArtworkSpace(width, imageSizes, gap = 12) {
	return imageSizes.reduce((total, image)=>total + width * image.height / image.width + gap, 0);
}

export function normalizePageArtwork(source) {
	source.querySelectorAll('img.bottomArtwork, img.topArtwork').forEach((image)=>{
		const container = source.ownerDocument.createElement('div');
		container.className = image.classList.contains('topArtwork') ? 'topArtwork wide' : 'bottomArtwork wide';
		image.classList.remove('topArtwork', 'bottomArtwork', 'wide');
		const paragraph = image.parentElement;
		if(paragraph?.tagName === 'P' && paragraph.children.length === 1 && !paragraph.textContent.trim()) {
			Object.assign(container.dataset, paragraph.dataset);
			paragraph.replaceWith(container);
		} else {
			image.before(container);
		}
		container.appendChild(image);
	});
}

export function measureArtworkHeights(source, geometry, css) {
	const artworks = [...source.querySelectorAll('.bottomArtwork, .topArtwork')];
	if(!artworks.length) return;
	const padding = geometry.padding.split(' ');
	const paddingLeft = parseFloat(padding[3] ?? padding[1] ?? padding[0]) || 0;
	const paddingRight = parseFloat(padding[1] ?? padding[0]) || 0;
	const pageContentWidth = geometry.width - paddingLeft - paddingRight;
	const container = source.ownerDocument.createElement('div');
	container.style.cssText = `position:fixed;left:-200vw;top:0;width:${pageContentWidth}px;visibility:hidden;pointer-events:none;`;
	const styleEl = source.ownerDocument.createElement('style');
	styleEl.textContent = `${css} .hb-measure-artwork { margin:0 !important; padding:0 !important; width:100% !important; } .hb-measure-artwork img { display:block; width:100% !important; height:auto !important; max-width:none !important; max-height:none !important; }`;
	source.ownerDocument.head.appendChild(styleEl);
	source.ownerDocument.body.appendChild(container);
	try {
		artworks.forEach((artwork)=>{
			const clone = artwork.cloneNode(true);
			clone.classList.add('hb-measure-artwork');
			container.appendChild(clone);
			artwork.dataset.artworkHeight = String(clone.offsetHeight);
			container.removeChild(clone);
		});
	} finally {
		styleEl.remove();
		container.remove();
	}
}

function paginationWorker(bottomArtworkSpace, normalizePageArtwork, measureArtworkHeights) {
	let cachedPolish = null;

	window.addEventListener('message', async (event)=>{
		if(event.source !== parent || event.data?.type !== 'paginate') return;
		const { html, css, geometry, token } = event.data;
		try {
			document.querySelectorAll('.pagedjs_pages').forEach((el)=>el.remove());
			const source = document.createElement('div');
			source.innerHTML = html;
			normalizePageArtwork(source);
			source.querySelectorAll('script, iframe, object, embed, meta, base, link, form').forEach((element)=>element.remove());
			source.querySelectorAll('.hbSourceMarker').forEach((marker)=>{
				const next = marker.nextElementSibling;
				if(next && !next.classList.contains('hbSourceMarker') && !next.classList.contains('columnSplit')) {
					next.dataset.hbSrc = marker.dataset.hbSrc;
					if(marker.dataset.hbRel) next.dataset.hbRel = marker.dataset.hbRel;
				}
				marker.remove();
			});
			source.querySelectorAll('img').forEach((image)=>image.loading = 'eager');
			await Promise.all([...source.querySelectorAll('img')].map((image)=>image.complete ? Promise.resolve() : new Promise((resolve)=>{
				image.addEventListener('load', resolve, { once: true });
				image.addEventListener('error', resolve, { once: true });
			})));
			source.querySelectorAll('.bottomArtwork, .topArtwork').forEach((artwork)=>{
				const image = artwork.querySelector('img');
				if(!image) return;
				if(!image.naturalWidth || !image.naturalHeight) throw new Error('Page artwork could not be loaded.');
			});
			measureArtworkHeights(source, geometry, css);
			const previewer = new window.Paged.Previewer();
			previewer.chunker.q.tick = (callback)=>queueMicrotask(callback);
			const numCols = Math.max(1, parseInt(geometry.columns, 10) || 2);
			const layoutCSS = `
				@page { size: ${geometry.width}px ${geometry.height}px; margin: ${geometry.padding}; }
				.pagedjs_page.page { padding: 0 !important; columns: auto !important; contain: none !important; content-visibility: visible !important; overflow: hidden; }
				.hb-auto-source, .hb-auto-source.page { width: auto !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; columns: auto !important; contain: none !important; content-visibility: visible !important; overflow: visible !important; background: none !important; box-shadow: none !important; }
				.hb-auto-source::before, .hb-auto-source::after { display: none !important; }
				.hb-auto-source + .hb-auto-source { break-before: page; }
				.hb-auto-source > .columnWrapper { display: contents; }
				.pagedjs_pagebox > .pagedjs_area > .pagedjs_page_content,
				.pagedjs_page_content { height: 100%; columns: ${geometry.columns} !important; column-gap: ${geometry.gap} !important; column-fill: auto; position: static !important; }
				.pagedjs_page_content:has(.frontCover, .insideCover, .backCover, .partCover),
				.page:has(.frontCover, .insideCover, .backCover, .partCover) .pagedjs_page_content { columns: 1 !important; }
				.pagedjs_page:has(.partCover), .page:has(.partCover) { --pagedjs-margin-top: 0px !important; }
				.pagedjs_page:has(.backCover), .page:has(.backCover) { --pagedjs-margin-top: 2.25cm !important; --pagedjs-margin-right: 1.3cm !important; --pagedjs-margin-bottom: 2cm !important; --pagedjs-margin-left: 1.3cm !important; }
				.pagedjs_page_content:has(.backCover) .hb-auto-source > .columnWrapper,
				.page:has(.backCover) .hb-auto-source > .columnWrapper { display: block !important; width: 7.6cm !important; }
				:where(.page:not(:has(.frontCover, .insideCover, .backCover, .partCover))) img:not([style*="position"]):not([style*="width"]):not([style*="height"]) { max-width: 100%; max-height: calc(${geometry.height}px - ${geometry.padding.split(' ')[0]} - ${geometry.padding.split(' ')[2]}); height: auto; object-fit: contain; }
				.page .block:not(.banner, .watermark) { display: block !important; }
				.page .columnSplit { display: block !important; margin: 0 !important; height: 0 !important; break-after: column !important; -webkit-column-break-after: always !important; -moz-column-break-after: always !important; }
				.page .columnSplit[data-column-split-suppressed="true"] { display: none !important; break-after: auto !important; -webkit-column-break-after: auto !important; -moz-column-break-after: auto !important; }
				.page h1, .page h2, .page h3, .page h4, .page h5, .page h6 { break-after: avoid; -webkit-column-break-after: avoid; break-inside: avoid; -webkit-column-break-inside: avoid; }
				.page .monster, .page blockquote, .page table, .page img { break-inside: avoid; -webkit-column-break-inside: avoid; }
				.page .toc { break-inside: auto !important; -webkit-column-break-inside: auto !important; }
				.page .toc.wide { column-span: none !important; columns: auto !important; width: auto !important; }
				.page .toc li { break-inside: avoid; -webkit-column-break-inside: avoid; }
				.page .toc :is(h3, h4) { break-after: auto !important; -webkit-column-break-after: auto !important; }
				.hb-auto-source:has(.bottomArtwork, .topArtwork) { position: static !important; }
				.pagedjs_pagebox > .pagedjs_area > .pagedjs_page_content:has(.bottomArtwork, .topArtwork),
				.pagedjs_page_content:has(.bottomArtwork, .topArtwork) { position: relative !important; }
				.page .bottomArtwork { position: absolute !important; bottom: 0 !important; top: auto !important; left: 0 !important; width: 100% !important; margin: 0 !important; padding: 0 !important; }
				.page .topArtwork { position: absolute !important; top: 0 !important; bottom: auto !important; left: 0 !important; width: 100% !important; margin: 0 !important; padding: 0 !important; }
				.page :is(.bottomArtwork, .topArtwork) p { margin: 0 !important; text-indent: 0; }
				.page :is(.bottomArtwork, .topArtwork) img { display: block; position: static !important; width: 100% !important; height: auto !important; max-width: none !important; max-height: none !important; }
			`;
			const polishKey = `${css}\n/*__LAYOUT__*/\n${layoutCSS}`;
			const initializeHandlers = previewer.initializeHandlers.bind(previewer);
			previewer.initializeHandlers = ()=>{
				if(cachedPolish?.key === polishKey && cachedPolish.inserted?.every((el)=>document.contains(el))) {
					previewer.size = cachedPolish.size;
					previewer.atpages = cachedPolish.atpages;
					const chunker = previewer.chunker;
					cachedPolish.handlerInstances.forEach((h)=>{
						h.chunker = chunker;
						h.styleSheet = previewer.polisher.styleSheet;
						if(h.needsLayout) h.needsLayout = [];
						if(h.resetCountersMap) h.resetCountersMap = new Map();
						for (const name in chunker.hooks) {
							if(name in h) chunker.hooks[name].register(h[name].bind(h));
						}
						if(typeof h.filter === 'function') {
							chunker.hooks.filter.register(h.filter.bind(h));
						}
					});
					return cachedPolish.handlers;
				}
				const handlerInstances = [];
				const origReg = previewer.polisher.hooks.onDeclaration.register;
				previewer.polisher.hooks.onDeclaration.register = function(fn) {
					return origReg.call(this, fn);
				};
				const trackedClasses = window.Paged.registeredHandlers;
				const origClasses = [...trackedClasses];
				window.Paged.registeredHandlers.length = 0;
				origClasses.forEach((Cls)=>{
					window.Paged.registeredHandlers.push(class extends Cls {
						constructor(...cArgs) {
							super(...cArgs);
							handlerInstances.push(this);
						}
					});
				});
				const handlers = initializeHandlers();
				window.Paged.registeredHandlers.length = 0;
				origClasses.forEach((Cls)=>window.Paged.registeredHandlers.push(Cls));
				previewer.__hbHandlerInstances = handlerInstances;
				const hook = previewer.polisher.hooks.onRule;
				const nativeSelector = (node)=>{
					if(!node) return false;
					if(node.type === 'PseudoClassSelector' && ['is', 'where', 'not', 'has'].includes(node.name)) return true;
					let found = false;
					node.children?.forEach((child)=>{ found ||= nativeSelector(child); });
					return found;
				};
				const nativeRuleSelector = (node)=>{
					if(!node) return false;
					if(node.type === 'Combinator' && node.name === '+') return true;
					if(node.type === 'PseudoClassSelector' && ['is', 'where', 'not', 'has', 'first-of-type', 'last-of-type', 'nth-of-type', 'nth-last-of-type'].includes(node.name)) return true;
					let found = false;
					node.children?.forEach((child)=>{ found ||= nativeRuleSelector(child); });
					return found;
				};
				const hasClassSelector = (node, className)=>{
					if(!node) return false;
					if(node.type === 'ClassSelector' && node.name === className) return true;
					let found = false;
					node.children?.forEach((child)=>{ found ||= hasClassSelector(child, className); });
					return found;
				};
				hook.hooks = hook.hooks.map((handler)=>(rule, item, list)=>{
					if(nativeRuleSelector(rule.prelude)) return;
					if(item && list && item !== list.head && item.prev === null && item.next === null) return;
					return handler(rule, item, { ...list, remove: ()=>{} });
				});
				const onDeclaration = previewer.polisher.hooks.onDeclaration;
				onDeclaration.hooks = onDeclaration.hooks.map((handler)=>(declaration, dItem, dList, rule)=>{
					const prelude = rule?.ruleNode?.prelude;
					if(nativeSelector(prelude)) return;
					const prop = declaration?.property;
					if(['break-before', 'break-after', 'page-break-before', 'page-break-after'].includes(prop)) {
						if(hasClassSelector(prelude, 'columnSplit')) return;
						const val = declaration.value?.children?.first?.()?.name;
						if(val === 'column' || val === 'avoid-column') return;
						if(val === 'avoid') {
							return handler(declaration, dItem, { ...dList, remove: ()=>{} }, rule);
						}
					}
					return handler(declaration, dItem, dList, rule);
				});
				return handlers;
			};
			const origPolishSetup = previewer.polisher.setup.bind(previewer.polisher);
			previewer.polisher.setup = ()=>{
				document.querySelectorAll('head > style').forEach((el)=>{
					if(el !== cachedPolish?.baseEl && !cachedPolish?.inserted?.includes(el)) el.remove();
				});
				if(cachedPolish?.key === polishKey && document.contains(cachedPolish.baseEl)) {
					previewer.polisher.base = cachedPolish.baseEl;
					const styleEl = document.createElement('style');
					document.head.appendChild(styleEl);
					previewer.polisher.styleEl = styleEl;
					previewer.polisher.styleSheet = styleEl.sheet;
					return previewer.polisher.styleSheet;
				}
				return origPolishSetup();
			};
			const origPolish = previewer.polisher.add.bind(previewer.polisher);
			previewer.polisher.add = async (...args)=>{
				if(cachedPolish?.key === polishKey && cachedPolish.inserted?.every((el)=>document.contains(el))) {
					previewer.size = cachedPolish.size;
					previewer.atpages = cachedPolish.atpages;
					return cachedPolish.sheet;
				}
				document.querySelectorAll('style[data-pagedjs-inserted-styles]').forEach((el)=>{
					if(el !== previewer.polisher.base) el.remove();
				});
				const sheet = await origPolish(...args);
				cachedPolish = {
					key              : polishKey,
					sheet,
					size             : previewer.size,
					atpages          : previewer.atpages,
					baseEl           : previewer.polisher.base,
					inserted         : [...previewer.polisher.inserted],
					handlers         : previewer.handlers,
					handlerInstances : previewer.__hbHandlerInstances || [],
				};
				return sheet;
			};
			const artworkSelector = '.bottomArtwork, .topArtwork';
			const hasPageArtwork = Boolean(source.querySelector(artworkSelector));
			const artworkSize = (artwork, gap = 12)=>{
				return Number(artwork.dataset.artworkHeight) + gap;
			};
			const reservePageArtwork = (wrapper, layout)=>{
				if(!hasPageArtwork) return;
				const artworks = [...wrapper.querySelectorAll(artworkSelector)];
				if(!artworks.length && !layout.artworkBounds) return;
				if(layout.artworkReservedCount === artworks.length) return;
				if(!layout.artworkBounds) {
					const bounds = layout.bounds;
					layout.artworkBounds = { top: bounds.top, left: bounds.left, right: bounds.right, bottom: bounds.bottom, width: bounds.width, height: bounds.height, x: bounds.x, y: bounds.y };
				}
				const bounds = layout.artworkBounds;
				const reserved = artworks.reduce((total, artwork)=>total + artworkSize(artwork), 0);
				const topReserved = artworks.filter((artwork)=>artwork.classList.contains('topArtwork')).reduce((total, artwork)=>total + artworkSize(artwork), 0);
				if(reserved >= bounds.height - 48) throw new Error('Page artwork is too tall for the printable page.');
				wrapper.style.setProperty('height', `${bounds.height - reserved}px`, 'important');
				const pageContent = wrapper.closest('.pagedjs_page_content') || wrapper;
				pageContent.style.setProperty('height', `${bounds.height - reserved}px`, 'important');
				pageContent.style.setProperty('margin-top', `${topReserved}px`, 'important');
				layout.bounds = { ...bounds, top: bounds.top + topReserved, y: bounds.top + topReserved, height: bounds.height - reserved, bottom: bounds.bottom - reserved + topReserved };
				layout.artworkReservedCount = artworks.length;
			};
			const syncColumnSplits = (wrapper, bounds)=>{
				if(!wrapper || !bounds || !bounds.width) return;
				if(!wrapper.querySelector('.columnSplit')) return;
				wrapper.querySelectorAll('.columnSplit[data-column-split-suppressed]').forEach((el)=>el.removeAttribute('data-column-split-suppressed'));
				const colWidth = bounds.width / numCols;
				const colWrappers = wrapper.querySelectorAll('.columnWrapper');
				const containers = colWrappers.length ? [...colWrappers] : [wrapper];
				for (const container of containers) {
					let activeColumnSplits = 0;
					let hasContentInColumnGroup = false;
					let hasContentAfterSplit = false;
					const children = [...container.children];
					for (let i = 0; i < children.length; i++) {
						const child = children[i];
						if(child.matches(artworkSelector) || child.classList.contains('hbSourceMarker')) continue;
						const style = window.getComputedStyle(child);
						if(style.display === 'none' && !child.classList.contains('columnSplit')) continue;
						if(style.columnSpan === 'all') {
							activeColumnSplits = 0;
							hasContentInColumnGroup = false;
							hasContentAfterSplit = false;
							continue;
						}
						if(child.classList.contains('columnSplit')) {
							const rect = child.getBoundingClientRect();
							const relX = rect.left - bounds.left;
							const colIndex = Math.max(0, Math.floor((relX + 10) / colWidth));
							if(!hasContentInColumnGroup || colIndex >= numCols - 1 || colIndex > activeColumnSplits || (activeColumnSplits > 0 && !hasContentAfterSplit)) {
								child.dataset.columnSplitSuppressed = 'true';
								if(hasContentInColumnGroup) {
									activeColumnSplits = Math.max(activeColumnSplits, colIndex);
									hasContentAfterSplit = true;
								}
							} else {
								const nextEl = children[i + 1];
								if(nextEl && !nextEl.classList.contains('columnSplit') && window.getComputedStyle(nextEl).columnSpan !== 'all') {
									const nextRelX = nextEl.getBoundingClientRect().left - bounds.left;
									const nextColIndex = Math.max(0, Math.floor((nextRelX + 10) / colWidth));
									if(nextColIndex > colIndex + 1) {
										child.dataset.columnSplitSuppressed = 'true';
										activeColumnSplits = colIndex + 1;
										hasContentAfterSplit = true;
										continue;
									}
								}
								activeColumnSplits = colIndex + 1;
								hasContentAfterSplit = false;
							}
							continue;
						}
						hasContentInColumnGroup = true;
						hasContentAfterSplit = true;
					}
				}
			};
			const isUnbreakableElement = (node, styles)=>{
				if(!node || node.nodeType !== 1) return false;
				if(['IMG', 'SVG', 'CANVAS', 'VIDEO', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6'].includes(node.tagName)) return true;
				const s = styles || window.getComputedStyle(node);
				return s.getPropertyValue('break-inside') === 'avoid' || s.getPropertyValue('-webkit-column-break-inside') === 'avoid';
			};
			const isOutOfFlow = (node)=>{
				let curr = node?.nodeType === 1 ? node : node?.parentElement;
				while (curr && !curr.classList?.contains('columnWrapper') && !curr.classList?.contains('pagedjs_page_content')) {
					const pos = window.getComputedStyle(curr).position;
					if(pos === 'absolute' || pos === 'fixed') return true;
					curr = curr.parentElement;
				}
				return false;
			};
			const checkPageOverflow = (wrapper, bounds)=>{
				if(!wrapper || !bounds || !bounds.width) return false;
				const end = Math.round(bounds.right) - 2;
				const vEnd = Math.round(bounds.bottom) + 1;
				const colWrappers = wrapper.querySelectorAll('.columnWrapper');
				const containers = colWrappers.length ? [...colWrappers] : [wrapper];
				for (const container of containers) {
					const children = container.children;
					let checked = 0;
					for (let i = children.length - 1; i >= 0 && checked < 6; i--) {
						const child = children[i];
						if(child.classList.contains('columnSplit') || child.matches(artworkSelector) || child.classList.contains('hbSourceMarker') || isOutOfFlow(child)) continue;
						checked++;
						for (const rect of child.getClientRects()) {
							if(rect.width === 0 && rect.height === 0) continue;
							if(Math.round(rect.left) >= end || Math.floor(rect.bottom) > vEnd) return true;
						}
					}
				}
				return false;
			};
			previewer.hooks.beforePreview.register(()=>{
				previewer.chunker.hooks.beforePageLayout.register((page)=>{
					if(!hasPageArtwork || page.blank) return;
					const originalLayout = page.layout.bind(page);
					page.layout = async (...args)=>{
						const breakToken = await originalLayout(...args);
						const layout = page.layoutMethod;
						if(!layout?.artworkReservedCount || page.wrapper.querySelector(artworkSelector)) return breakToken;
						page.area.style.setProperty('height', `${layout.artworkBounds.height}px`, 'important');
						page.area.style.setProperty('margin-top', '0px', 'important');
						page.element.dataset.hbDeferArtwork = 'true';
						try {
							return await originalLayout(...args);
						} finally {
							delete page.element.dataset.hbDeferArtwork;
						}
					};
				});
				previewer.chunker.hooks.afterParsed.register((parsed)=>{
					parsed.querySelectorAll('.hb-auto-source').forEach((srcEl)=>{
						srcEl.classList.add('page');
					});
					parsed.querySelectorAll('.hbSourceMarker').forEach((marker)=>{
						marker.removeAttribute('data-break-after');
						marker.removeAttribute('data-break-before');
						const next = marker.nextElementSibling;
						if(next && marker.dataset?.previousBreakAfter) {
							next.dataset.previousBreakAfter = marker.dataset.previousBreakAfter;
							marker.removeAttribute('data-previous-break-after');
						}
					});
					parsed.querySelectorAll('.columnSplit').forEach((split)=>{
						split.removeAttribute('data-break-after');
						split.removeAttribute('data-break-before');
						const next = split.nextElementSibling;
						if(next?.dataset?.previousBreakAfter === 'always') {
							next.removeAttribute('data-previous-break-after');
						}
					});
				});
				previewer.chunker.hooks.renderNode.register((clone, node, layout)=>{
					if(clone?.nodeType === 1 && clone.tagName === 'DD' && clone.parentElement?.tagName === 'DL' && node?.nextElementSibling) {
						clone.after('\n');
					}
					if(clone?.nodeType === 1 && (clone.classList.contains('columnSplit') || clone.parentElement?.classList?.contains('columnWrapper'))) {
						syncColumnSplits(layout.element, layout.bounds);
					}
				});
				previewer.chunker.hooks.onPageLayout.register((wrapper, token, layout)=>{
					wrapper.closest?.('.pagedjs_page')?.classList.add('page');
					layout.gap = 0;
					let lastCleanSpanNode = null;
					const origShouldBreak = layout.shouldBreak.bind(layout);
					layout.shouldBreak = (node, limiter)=>{
						if(wrapper.closest('.pagedjs_page')?.dataset.hbDeferArtwork === 'true' && node?.nodeType === 1 && node.matches(artworkSelector)) return true;
						reservePageArtwork(wrapper, layout);
						if(origShouldBreak(node, limiter)) return true;
						if(node?.nodeType === 1 && !node.classList.contains('hbSourceMarker') && node.parentElement?.classList?.contains('columnWrapper')) {
							syncColumnSplits(wrapper, layout.bounds);
							const overflowing = checkPageOverflow(wrapper, layout.bounds);
							if(overflowing) return true;
							if((node.tagName === 'H1' || node.classList.contains('wide')) && !node.matches(artworkSelector)) {
								lastCleanSpanNode = node;
							}
						}
						return false;
					};
					const origHasOverflow = layout.hasOverflow.bind(layout);
					layout.hasOverflow = (element, bounds = layout.bounds)=>{
						reservePageArtwork(element, layout);
						bounds = layout.bounds;
						syncColumnSplits(element, bounds);
						return checkPageOverflow(element, bounds) || origHasOverflow(element, bounds);
					};
					const origFindOverflow = layout.findOverflow.bind(layout);
					layout.findOverflow = (rendered, bounds = layout.bounds, gap = layout.gap)=>{
						syncColumnSplits(rendered, bounds);
						const vStart = Math.round(bounds.top);
						const vEnd = Math.round(bounds.bottom);
						const pageHeight = vEnd - vStart;
						let range = origFindOverflow(rendered, bounds, gap);
						if(range) {
							const startCandidate = (range.startContainer.nodeType === 1 && range.startOffset < range.startContainer.childNodes.length)
								? range.startContainer.childNodes[range.startOffset]
								: range.startContainer;
							if(isOutOfFlow(startCandidate)) range = undefined;
						}
						if(range) {
							const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
							const blockContainer = startEl?.closest?.('.columnWrapper > .block, .columnWrapper > blockquote');
							if(blockContainer) {
								const cs = window.getComputedStyle(blockContainer);
								const bottomExtra = Math.ceil((parseFloat(cs.paddingBottom) || 0) + (parseFloat(cs.borderBottomWidth) || 0) + 15);
								if(bottomExtra > 0 && bounds.height > bottomExtra + 40) {
									const shrunkBounds = { ...bounds, bottom: bounds.bottom - bottomExtra, height: bounds.height - bottomExtra };
									range = origFindOverflow(rendered, shrunkBounds, gap) || range;
								}
							}
						}
						if(!range && checkPageOverflow(rendered, bounds)) {
							const colWrappers = rendered.querySelectorAll('.columnWrapper');
							const containers = colWrappers.length ? [...colWrappers] : [rendered];
							for (const container of containers) {
								for (const child of container.children) {
									if(child.classList.contains('columnSplit') || child.matches(artworkSelector) || child.classList.contains('hbSourceMarker') || isOutOfFlow(child)) continue;
									const pos = child.getBoundingClientRect();
									const top = Math.round(pos.top);
									const bottom = Math.floor(pos.bottom);
									if(bottom > vEnd + 1 && top > vStart + 5) {
										range = document.createRange();
										range.selectNode(child);
										break;
									}
								}
								if(range) break;
							}
						}
						if(!range) return range;
						let startNode = range.startContainer;
						if(startNode.nodeType === 1 && range.startOffset < startNode.childNodes.length && startNode.childNodes[range.startOffset]?.nodeType === 1) {
							startNode = startNode.childNodes[range.startOffset];
						}
						let curr = startNode.nodeType === 1 ? startNode : startNode.parentElement;
						while (curr && curr !== rendered && !curr.classList?.contains('columnWrapper') && !curr.classList?.contains('hb-auto-source')) {
							if(isUnbreakableElement(curr)) {
								const rect = curr.getBoundingClientRect();
								const fitsPage = rect.height <= pageHeight + 1;
								if(fitsPage ? rect.top > vStart + 5 : rect.top > vStart + pageHeight * 0.3) {
									startNode = curr;
								}
							}
							curr = curr.parentElement;
						}
						if(startNode.nodeType === 1 && startNode.tagName === 'IMG' && startNode.parentElement?.tagName === 'P') {
							const p = startNode.parentElement;
							if(!p.textContent.trim()) startNode = p;
						}
						if(lastCleanSpanNode?.dataset?.ref) {
							const renderedSpan = rendered.querySelector(`[data-ref="${lastCleanSpanNode.dataset.ref}"]`);
							if(renderedSpan && startNode !== renderedSpan && (renderedSpan.compareDocumentPosition(startNode) & Node.DOCUMENT_POSITION_PRECEDING)) {
								startNode = renderedSpan;
							}
						}
						if(startNode.nodeType === 1 && startNode.parentElement?.classList?.contains('columnWrapper')) {
							const hasEarlierContent = (el)=>{
								let p = el.previousElementSibling;
								while (p) {
									if(!p.classList.contains('columnSplit') && !p.classList.contains('hbSourceMarker') && window.getComputedStyle(p).display !== 'none') return true;
									p = p.previousElementSibling;
								}
								return false;
							};
							while (startNode.dataset?.breakBefore === 'avoid' || startNode.dataset?.previousBreakAfter === 'avoid') {
								let prev = startNode.previousElementSibling;
								while (prev && (prev.classList.contains('columnSplit') || prev.classList.contains('hbSourceMarker'))) prev = prev.previousElementSibling;
								if(!prev || !hasEarlierContent(prev)) break;
								startNode = prev;
							}
							const prevMarker = startNode.previousElementSibling;
							if(prevMarker?.classList?.contains('hbSourceMarker')) startNode = prevMarker;
						}
						if(startNode.nodeType === 1 && startNode !== range.startContainer) {
							const newRange = document.createRange();
							newRange.selectNode(startNode);
							newRange.setEndAfter(rendered.lastChild);
							return newRange;
						}
						return range;
					};
				});
				previewer.chunker.hooks.afterPageLayout.register((pageElement)=>{
					if(!pageElement.textContent.trim() && !pageElement.querySelector('img, svg, canvas, video, hr')) {
						pageElement.dataset.hbEmptyPage = 'true';
					}
				});
				previewer.chunker.hooks.beforeParsed.register(async ()=>{
					await document.fonts.ready;
				});
			});
			const flow = await previewer.preview(source.innerHTML, [{ [document.baseURI]: css }, { [document.baseURI]: layoutCSS }], document.body);
			const baseStylesText = [...document.querySelectorAll('style[data-pagedjs-inserted-styles]')].map((style)=>style.textContent).join('\n');
			const dynamicRules = previewer.polisher.styleSheet?.cssRules ? [...previewer.polisher.styleSheet.cssRules].map((rule)=>rule.cssText).join('\n') : '';
			const dynamicStylesText = dynamicRules || previewer.polisher.styleEl?.textContent || '';
			const pages = flow.pages
				.filter((page)=>page.element.dataset.hbEmptyPage !== 'true' || flow.pages.length === 1)
				.map((page)=>page.element.outerHTML);
			document.querySelectorAll('.pagedjs_pages').forEach((el)=>el.remove());
			parent.postMessage({ type: 'paginated', token, pages, styles: `${baseStylesText}\n${dynamicStylesText}`, baseStylesText, dynamicStylesText }, event.origin);
		} catch (error) {
			parent.postMessage({ type: 'pagination-error', token, message: error.message, stack: error.stack }, event.origin);
		}
	});
	parent.postMessage({ type: 'pagination-ready' }, '*');
}

let workerPool = null;

const getOrCreateWorker = ({ baseUrl, engineUrl })=>{
	if(workerPool && workerPool.baseUrl === baseUrl && workerPool.engineUrl === engineUrl && document.contains(workerPool.frame)) {
		return workerPool;
	}
	workerPool?.frame?.remove();
	const frame = document.createElement('iframe');
	const nonce = crypto.randomUUID();
	frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
	frame.setAttribute('aria-hidden', 'true');
	frame.style.cssText = 'position:fixed;left:-100000px;top:0;width:1200px;height:1200px;visibility:hidden;pointer-events:none;';
	let markReady;
	const ready = new Promise((resolve)=>{ markReady = resolve; });
	const onReady = (event)=>{
		if(event.source === frame.contentWindow && event.origin === location.origin && event.data?.type === 'pagination-ready') {
			window.removeEventListener('message', onReady);
			markReady();
		}
	};
	window.addEventListener('message', onReady);
	const escapeAttribute = (value)=>value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
	frame.srcdoc = `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="script-src 'nonce-${nonce}'; object-src 'none'; frame-src 'none'; form-action 'none';"><base href="${escapeAttribute(baseUrl)}"><script nonce="${nonce}" src="${escapeAttribute(new URL(engineUrl, location.href).href)}"></script></head><body><script nonce="${nonce}">(${paginationWorker.toString()})(${bottomArtworkSpace.toString()}, ${normalizePageArtwork.toString()}, ${measureArtworkHeights.toString()})</script></body></html>`;
	document.body.appendChild(frame);
	workerPool = { frame, baseUrl, engineUrl, ready };
	return workerPool;
};

export function paginateAutomatically({ html, css, baseStyles = '', geometry, baseUrl, engineUrl, signal }) {
	return new Promise((resolve, reject)=>{
		if(!engineUrl) return reject(new Error('The pagination engine URL is required.'));
		if(signal?.aborted) return reject(new DOMException('Pagination cancelled', 'AbortError'));
		const worker = getOrCreateWorker({ baseUrl, engineUrl });
		const token = crypto.randomUUID();
		const cleanup = ()=>{
			clearTimeout(timeout);
			window.removeEventListener('message', onMessage);
			signal?.removeEventListener('abort', abort);
		};
		const abort = ()=>{
			cleanup();
			reject(new DOMException('Pagination cancelled', 'AbortError'));
		};
		const onMessage = (event)=>{
			if(event.source !== worker.frame.contentWindow || event.origin !== location.origin) return;
			if(event.data?.token === token) {
				cleanup();
				if(event.data.type === 'pagination-error') reject(Object.assign(new Error(event.data.message), { stack: event.data.stack }));
				else resolve(event.data);
			}
		};
		const timeout = setTimeout(()=>{
			cleanup();
			worker.frame.remove();
			if(workerPool === worker) workerPool = null;
			reject(new Error('Automatic pagination timed out.'));
		}, 60000);
		window.addEventListener('message', onMessage);
		signal?.addEventListener('abort', abort, { once: true });
		worker.ready.then(()=>{
			if(signal?.aborted) return;
			worker.frame.contentWindow?.postMessage({ type: 'paginate', html, css: `${baseStyles}\n${css}`, geometry, token }, location.origin);
		});
	});
}