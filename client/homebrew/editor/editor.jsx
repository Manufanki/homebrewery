/*eslint max-lines: ["warn", {"max": 500, "skipBlankLines": true, "skipComments": true}]*/
import './editor.less';
import React, { useState, useRef, useEffect, forwardRef, useImperativeHandle } from 'react';
import dedent from 'dedent';

import CodeEditor from '@components/codeEditor/codeEditor.jsx';
import { getSourceBlocks, blockAtNode, blockAtViewportCenter, blockAtOffset, blocksInRange, highlightBlocks } from './sourceSync.js';
import SnippetBar from './snippetbar/snippetbar.jsx';
import MetadataEditor from './metadataEditor/metadataEditor.jsx';
import SettingsEditor from './settingsEditor/settingsEditor.jsx';
import StylePresetBar from './stylePresetBar.jsx';

const EDITOR_THEME_KEY = 'HB_editor_theme';
const EDITOR_SETTINGS_KEY = 'HB_edit_settings';

import defaultCM5Theme from '@themes/codeMirror/default.js';
import darkbrewery from '@themes/codeMirror/darkbrewery.js';
import cm5Themes from 'codemirror-5-themes';

const themes = { default: defaultCM5Theme, ...cm5Themes, darkbrewery };

const EditorThemes = Object.entries(themes)
	.filter(([name, value])=>Array.isArray(value) && !name.endsWith('Init') && !name.endsWith('Style'))
	.map(([name])=>name);

const themeNames = Object.entries(themes)
  .filter(([name, value])=>Array.isArray(value) &&
    !name.endsWith('Init') &&
    !name.endsWith('Style')
  )
  .map(([name])=>name);

const EditorThemeNameList = [
	'default',
	...themeNames
    .filter((name)=>name !== 'default')
    .sort((a, b)=>a.localeCompare(b))
];

//const PAGEBREAK_REGEX_V3 = /^(?=\\page(?:break)?(?: *{[^\n{}]*})?$)/m;
//const SNIPPETBREAK_REGEX_V3 = /^\\snippet\ .*$/;
const DEFAULT_STYLE_TEXT = dedent`
				/*=======---  Example CSS styling  ---=======*/
				/* Any CSS here will apply to your document! */

				.myExampleClass {
					color: black;
				}`;

const DEFAULT_SNIPPET_TEXT = dedent`
				\snippet example snippet
				
				The text between \`\snippet title\` lines will become a snippet of name \`title\` as this example provides.
				
				This snippet is accessible in the brew tab, and will be inherited if the brew is used as a theme.
`;
let isJumping = false;
let jumpSource = null;

const Editor = forwardRef(
	(
		{
			brew = {},

			onBrewChange = ()=>{},
			reportError = ()=>{},

			onCursorPageChange = ()=>{},
			onViewPageChange = ()=>{},

			renderer = 'legacy',

			moveBrew,
			moveSource,
			liveScroll,

			setMoveArrows,
			updateBrew,
			showEditButtons,
			themeBundle,
			userThemes,

			currentEditorCursorPageNum = 1,
			currentEditorViewPageNum = 1,
			currentBrewRendererPageNum = 1,
		},
		ref,
	)=>{
		const [view, setView] = useState('text'); // 'text', 'style', 'meta', 'snippet'
		const [snippetBarHeight, setSnippetBarHeight] = useState(26);
		const [isDark, setIsDark] = useState(false);
		const [editorSettings, setEditorSettings] = useState({
			autoCloseBrackets : true,
			showImagePreviews : true,
			activeLineShading : true,
			lineNumbers       : true,
			fontSize          : 1,
			editorTheme       : 'default',
		});

		const editor = useRef(null);
		const codeEditor = useRef(null);
		const throttleBrewMove = useRef(null);
		const activeViewRef = useRef(view);
		activeViewRef.current = view;
		const selectingFromPreview = useRef(false);

		const isText = ()=>isView('text');
		const isStyle = ()=>isView('style');
		const isMeta = ()=>isView('meta');
		const isSnip = ()=>isView('snippet');
		const isSettings = ()=>isView('settings');

		const isView = (name)=>view === name;

		useEffect(()=>{
			const brewRenderer = document.getElementById('BrewRenderer');
			brewRenderer.onload = ()=>{
				brewRenderer.contentDocument?.addEventListener('keydown', handleControlKeys);
				brewRenderer.contentDocument?.addEventListener('mouseup', handlePreviewSelection);
			};
			document.addEventListener('keydown', handleControlKeys);

			const localEditorTheme = window.localStorage.getItem(EDITOR_THEME_KEY);
			if(localEditorTheme && EditorThemes.includes(localEditorTheme)) {
				setEditorSettings({ ...editorSettings, editorTheme: localEditorTheme });
			} else setEditorSettings({ ...editorSettings, editorTheme: 'default' });
			const localEditorSettings = window.localStorage.getItem(EDITOR_SETTINGS_KEY);
			if(localEditorSettings) setEditorSettings(JSON.parse(localEditorSettings));
			const snippetBar = document.querySelector('.editor > .snippetBar');
			if(!snippetBar) return;

			const resizeObserver = new ResizeObserver((entries)=>{
				const height = document.querySelector('.editor > .snippetBar').offsetHeight;
				setSnippetBarHeight(height);
			});
			resizeObserver.observe(snippetBar);

			return ()=>{
				if(resizeObserver) resizeObserver.disconnect();
			};
		}, []);

		useEffect(()=>{ if(moveBrew) jumpPreviewToCursor(); }, [moveBrew]);
		useEffect(()=>{ if(moveSource) jumpEditorToPreview(); }, [moveSource]);
		useEffect(()=>{ if(liveScroll) sourceJump(currentBrewRendererPageNum, false); }, [currentBrewRendererPageNum, liveScroll]);
		useEffect(()=>{ if(liveScroll) brewJump(currentEditorViewPageNum, false); }, [currentEditorViewPageNum, liveScroll]);
		useEffect(()=>{ if(liveScroll) brewJump(currentEditorCursorPageNum, false); }, [currentEditorCursorPageNum, liveScroll]);

		const handleFormatCode = ()=>{
			codeEditor.current?.formatCode();
		};

		const handleControlKeys = (e)=>{
			if(!(e.ctrlKey && e.metaKey && e.shiftKey)) return;
			const LEFTARROW_KEY = 37;
			const RIGHTARROW_KEY = 39;
			if(e.keyCode == RIGHTARROW_KEY) jumpPreviewToCursor();
			if(e.keyCode == LEFTARROW_KEY) jumpEditorToPreview();
			if(e.keyCode == LEFTARROW_KEY || e.keyCode == RIGHTARROW_KEY) {
				e.stopPropagation();
				e.preventDefault();
			}
		};

		const updateCurrentCursorPage = (pageNumber)=>{
			onCursorPageChange(pageNumber);
		};

		const updateCurrentViewPage = (pageNumber)=>{
			onViewPageChange(pageNumber);
		};

		const handleInject = (injectText)=>{
			codeEditor.current?.injectText(injectText);
		};

		const handleViewChange = (newView)=>{
			setMoveArrows(newView === 'text');
			setView(newView);
		};
		useEffect(()=>{
			codeEditor.current?.focus();
		}, [view]);

		const previewDocument = ()=>window.frames['BrewRenderer']?.contentDocument;

		// Preview -> editor: selecting or clicking a preview block selects its source in the editor.
		const handlePreviewSelection = (event)=>{
			if(activeViewRef.current !== 'text' || !codeEditor.current) return;
			const doc = previewDocument();
			const blocks = getSourceBlocks(doc);
			const selection = doc.getSelection();
			const hasText = selection && !selection.isCollapsed;
			const start = blockAtNode(blocks, hasText ? selection.anchorNode : event.target);
			const end = hasText ? blockAtNode(blocks, selection.focusNode) : start;
			if(!start || !end) return;

			selectingFromPreview.current = true;
			try {
				codeEditor.current.selectRange(Math.min(start.from, end.from), Math.max(start.to, end.to));
			} finally {
				selectingFromPreview.current = false;
			}
		};

		// Editor -> preview: the selected source blocks are highlighted in the preview.
		const handleSourceSelection = (from, to, docChanged)=>{
			if(activeViewRef.current !== 'text' || docChanged) return;
			const doc = previewDocument();
			if(!doc) return;
			highlightBlocks(doc, blocksInRange(getSourceBlocks(doc), from, to), { scroll: !selectingFromPreview.current });
		};

		// Arrow right: scroll the preview to the block at the editor cursor.
		const jumpPreviewToCursor = ()=>{
			if(activeViewRef.current !== 'text' || !codeEditor.current) return;
			const doc = previewDocument();
			const block = blockAtOffset(getSourceBlocks(doc), codeEditor.current.getCursorPosition());
			if(!block?.element) return brewJump();
			highlightBlocks(doc, [block], { scroll: true });
		};

		// Arrow left: select the source block at the center of the preview in the editor.
		const jumpEditorToPreview = ()=>{
			if(activeViewRef.current !== 'text' || !codeEditor.current) return;
			const doc = previewDocument();
			const root = doc?.documentElement;
			const blocks = getSourceBlocks(doc);
			const centerElement = root ? doc.elementFromPoint(root.clientWidth / 2, root.clientHeight / 2) : null;
			const block = blockAtNode(blocks, centerElement) || (root ? blockAtViewportCenter(blocks, root.clientHeight) : null);
			if(!block) return sourceJump();
			highlightBlocks(doc, [block], { scroll: false });
			selectingFromPreview.current = true;
			try {
				codeEditor.current.selectRange(block.from, block.to);
			} finally {
				selectingFromPreview.current = false;
			}
		};

		const brewJump = (targetPage = currentEditorCursorPageNum, smooth = true)=>{
			if(!window || !isText() || isJumping || jumpSource === 'source') return;

			const brewRenderer =
				window.frames['BrewRenderer'].contentDocument.getElementsByClassName('brewRenderer')[0];

			const currentPos = brewRenderer.scrollTop;

			const rendererDocument = window.frames['BrewRenderer'].contentDocument;
			const targetElement = rendererDocument.querySelector(`.automaticPages > .page[data-source-page="${targetPage}"]`) || rendererDocument.getElementById(`p${targetPage}`);
			if(!targetElement) return;
			const targetPos = targetElement.getBoundingClientRect().top;

			let scrollingTimeout;

			const checkIfScrollComplete = ()=>{// Prevent interrupting a scroll in progress if user clicks multiple times
				clearTimeout(scrollingTimeout);// Reset the timer every time a scroll event occurs

				scrollingTimeout = setTimeout(()=>{
					isJumping = false;
					jumpSource = null;

					brewRenderer.removeEventListener('scroll', checkIfScrollComplete);
				}, 150);// If 150 ms pass without a brewRenderer scroll event, assume scrolling is done
			};

			isJumping = true;
			jumpSource = 'brew';

			checkIfScrollComplete();
			brewRenderer.addEventListener('scroll', checkIfScrollComplete);

			if(smooth) {
				const bouncePos = targetPos >= 0 ? -30 : 30; //Do a little bounce before scrolling
				const now = Date.now();

				if(now - throttleBrewMove.current >= 500) {
					throttleBrewMove.current = now;

					brewRenderer.scrollTo({ top: currentPos + bouncePos, behavior: 'smooth' });

					setTimeout(()=>{
						brewRenderer.scrollTo({	top: currentPos + targetPos, behavior: 'smooth', block: 'start' });
					}, 100);
				}
			} else {
				brewRenderer.scrollTo({ top : currentPos + targetPos, behavior : 'instant', block : 'start',
				});
			}
		};

		const sourceJump = (targetPage = currentBrewRendererPageNum, smooth = true)=>{
			if(!isText() || isJumping || jumpSource === 'brew') return;

			if(!codeEditor.current) return;
			jumpSource = 'source';

			codeEditor.current.scrollToPage(targetPage);
			setTimeout(()=>{
				jumpSource = null;
			}, 200);
		};

		const updateEditorTheme = (newTheme)=>{
			window.localStorage.setItem(EDITOR_THEME_KEY, newTheme);
			setEditorSettings({ ...editorSettings, editorTheme: newTheme });
		};

		const updateEditorSettings = (newEditorSettings)=>{
			window.localStorage.setItem(EDITOR_SETTINGS_KEY, JSON.stringify(newEditorSettings));
			setEditorSettings(newEditorSettings);
		};

		const renderEditor = ()=>{
			if(isText()) {
				return (
					<>
						<CodeEditor
							key='codeEditor'
							ref={codeEditor}
							language='gfm'
							tab='brewText'
							view={view}
							value={brew.text}
							onChange={onBrewChange('text')}
							onCursorChange={(page)=>updateCurrentCursorPage(page)}
							onSelectionChange={handleSourceSelection}
							onViewChange={(page)=>updateCurrentViewPage(page)}
							editorTheme={editorSettings.editorTheme}
							onThemeChange={setIsDark}
							renderer={brew.renderer}
							style={{ height: `calc(100% - ${snippetBarHeight}px)` }}
							settings={editorSettings}
						/>
					</>
				);
			}
			if(isStyle()) {
				return (
					<div className='styleEditorPane' style={{ height: `calc(100% - ${snippetBarHeight}px)` }}>
						<StylePresetBar css={brew.style ?? DEFAULT_STYLE_TEXT} templateId={brew.styleTemplate} onApply={onBrewChange('metadata')} />
						<CodeEditor
							key='codeEditor'
							ref={codeEditor}
							language='css'
							tab='brewStyles'
							view={view}
							value={brew.style ?? DEFAULT_STYLE_TEXT}
							onChange={onBrewChange('style')}
							editorTheme={editorSettings.editorTheme}
							onThemeChange={setIsDark}
							renderer={brew.renderer}
							style={{ flex: 1, minHeight: 0 }}
							settings={editorSettings}
						/>
					</div>
				);
			}
			if(isSnip()) {
				if(!brew.snippets) {
					brew.snippets = DEFAULT_SNIPPET_TEXT;
				}
				return (
					<>
						<CodeEditor
							key='codeEditor'
							ref={codeEditor}
							language='gfm'
							tab='brewSnippets'
							view={view}
							value={brew.snippets}
							onChange={onBrewChange('snippets')}
							enableFolding={true}
							editorTheme={editorSettings.editorTheme}
							onThemeChange={setIsDark}
							renderer={brew.renderer}
							style={{ height: `calc(100% - 25px)` }}
							settings={editorSettings}
						/>
					</>
				);
			}
			if(isMeta()) {
				return (
					<>
						<CodeEditor key='codeEditor' tab='brewMetadata' editorTheme={editorSettings.editorTheme} onThemeChange={setIsDark} view={view} style={{ display: 'none' }} settings={editorSettings} />
						<MetadataEditor
							metadata={brew}
							themeBundle={themeBundle}
							onChange={onBrewChange('metadata')}
							reportError={reportError}
							userThemes={userThemes}
						/>
					</>
				);
			}
			if(isSettings()){
				return (
					<>
						<CodeEditor
							key='codeEditor'
							tab='brewSettings' //necessary or the brew object loses its contents, culprit possibly on the tab dependent useEffect in codeEditor.jsx
							view={view}
							style={{ display: 'none' }}
							editorTheme={editorSettings.editorTheme}
							onThemeChange={setIsDark}
							settings={editorSettings}
						/>
						<SettingsEditor
							settings={editorSettings}
							EditorThemeNameList={EditorThemeNameList}
							updateSettings={updateEditorSettings}
						/>
					</>
				);
			}
		};

		const redo = ()=>codeEditor.current?.redo();
		const historySize = ()=>codeEditor.current?.historySize();
		const undo = ()=>codeEditor.current?.undo();
		const foldCode = ()=>codeEditor.current?.foldAll();
		const unfoldCode = ()=>codeEditor.current?.unfoldAll();

		//Called when there are changes to the editor's dimensions
		const update = ()=>{};

		useImperativeHandle(ref, ()=>({
			update,
			undo,
			redo,
			foldCode,
			unfoldCode,
			historySize,
		}));
		return (
			<div className={`editor${isDark ? ' darkMode' : ''}`} ref={editor}>
				<SnippetBar
					brew={brew}
					view={view}
					onViewChange={handleViewChange}
					onInject={handleInject}
					showEditButtons={showEditButtons}
					renderer={renderer}
					theme={brew.theme}
					undo={undo}
					redo={redo}
					foldCode={foldCode}
					unfoldCode={unfoldCode}
					formatCode={isStyle() ? handleFormatCode : null}
					historySize={historySize()}
					currentEditorTheme={editorSettings.editorTheme}
					updateEditorTheme={updateEditorTheme}
					themeBundle={themeBundle}
					cursorPos={codeEditor.current?.getCursorPosition() || {}}
					updateBrew={updateBrew}
				/>

				{renderEditor()}
			</div>
		);
	}
);

export default Editor;
