import React, { useState, useEffect } from 'react';
import Nav from './nav.jsx';
import { printCurrentBrew, exportCurrentBrewPdf } from '@shared/helpers.js';

export default function({ title = '' }){
	const [printing, setPrinting] = useState(false);
	const [exporting, setExporting] = useState(false);
	const [exportError, setExportError] = useState(null);

	// listen for print cycle events to display "loading" message since it can take some time.
	useEffect(()=>{
		document.addEventListener('print:startprep', handlePrintStartPrep);
		document.addEventListener('print:finishedprep', handlePrintPrepFinished);
		return ()=>{
			document.removeEventListener('print:startprep', handlePrintStartPrep);
			document.removeEventListener('print:finishedprep', handlePrintPrepFinished);
		};
	}, []);

	const handlePrintStartPrep = ()=>{ setPrinting(true); };

	const handlePrintPrepFinished = ()=>{ setPrinting(false);	};

	const handleExport = async ()=>{
		if(exporting) return;
		setExporting(true);
		setExportError(null);
		try {
			await exportCurrentBrewPdf(title || document.title);
		} catch (error) {
			console.error(error);
			setExportError(error.message);
		} finally {
			setExporting(false);
		}
	};

	if(!global.config?.pdfExport) {
		return <Nav.item onClick={printCurrentBrew} color='purple' icon='far fa-file-pdf'>
			{printing ? 'loading' : 'get PDF'}
		</Nav.item>;
	}

	let label = 'get PDF';
	if(exportError) label = 'PDF failed';
	if(printing) label = 'loading';
	if(exporting) label = 'exporting';

	return <Nav.dropdown className='print-menu'>
		<Nav.item color={exportError ? 'red' : 'purple'} icon='far fa-file-pdf' title={exportError || undefined}>
			{label}
		</Nav.item>
		<Nav.item color='purple' icon='fas fa-bookmark' onClick={handleExport} disabled={exporting} title='Render a PDF on the server with bookmarks for every heading'>
			PDF with bookmarks
		</Nav.item>
		<Nav.item color='purple' icon='fas fa-print' onClick={printCurrentBrew} title='Open the browser print dialog'>
			print dialog
		</Nav.item>
	</Nav.dropdown>;
};
