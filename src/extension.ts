import * as vscode from 'vscode';
import { colord, extend } from 'colord';
import a11yPlugin from 'colord/plugins/a11y';
import { resolveTailwindColor, getClosestCompliantColor } from './tailwindUtils';

extend([a11yPlugin]);

export function activate(context: vscode.ExtensionContext) {
    const diagnosticCollection = vscode.languages.createDiagnosticCollection('tailwind-a11y');
    context.subscriptions.push(diagnosticCollection);

    // Subscribe to document changes
    context.subscriptions.push(
        vscode.workspace.onDidChangeTextDocument(event => {
            updateDiagnostics(event.document, diagnosticCollection);
        })
    );

    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument(document => {
            updateDiagnostics(document, diagnosticCollection);
        })
    );

    // Initial check for all open documents
    vscode.workspace.textDocuments.forEach(doc => updateDiagnostics(doc, diagnosticCollection));

    // Register Quick Fix provider
    context.subscriptions.push(
        vscode.languages.registerCodeActionsProvider(
            { scheme: 'file', language: '*' },
            new TailwindA11yQuickFixProvider(),
            {
                providedCodeActionKinds: [vscode.CodeActionKind.QuickFix]
            }
        )
    );
}

function updateDiagnostics(document: vscode.TextDocument, collection: vscode.DiagnosticCollection) {
    if (!['html', 'javascript', 'javascriptreact', 'typescript', 'typescriptreact', 'vue', 'svelte'].includes(document.languageId)) {
        return;
    }

    const text = document.getText();
    const diagnostics: vscode.Diagnostic[] = [];

    // Regex to find class/className attributes
    const classRegex = /(?:class|className)=(?:["']([^"']*)["']|\{([^}]*)\})/g;
    let match;

    while ((match = classRegex.exec(text)) !== null) {
        const fullMatch = match[0];
        const classValue = match[1] || match[2];
        if (!classValue) continue;

        const classes = classValue.split(/\s+/);
        
        // 1. Color Contrast Check
        const bgClass = classes.find(c => c.startsWith('bg-') && !c.includes(':'));
        const textClass = classes.find(c => (c.startsWith('text-')) && !c.includes(':') && !c.match(/text-(xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl)/));

        if (textClass) {
            const bgColor = bgClass ? resolveTailwindColor(bgClass.replace('bg-', '')) : '#ffffff'; // Assume white background if none specified
            const textColor = resolveTailwindColor(textClass.replace('text-', ''));

            if (bgColor && textColor) {
                const contrast = colord(bgColor).contrast(textColor);
                if (contrast < 4.5) {
                    const startPos = document.positionAt(match.index + fullMatch.indexOf(classValue));
                    const endPos = document.positionAt(match.index + fullMatch.indexOf(classValue) + classValue.length);
                    const range = new vscode.Range(startPos, endPos);

                    const diagnostic = new vscode.Diagnostic(
                        range,
                        `Low contrast ratio: ${contrast.toFixed(2)}. ${bgClass ? '' : '(Assuming white background) '}WCAG requires at least 4.5 for normal text.`,
                        vscode.DiagnosticSeverity.Warning
                    );
                    diagnostic.code = 'contrast-issue';
                    diagnostic.source = 'Tailwind A11y';
                    diagnostics.push(diagnostic);
                }
            }
        }

        // 2. Missing Focus States
        const isInteractive = /<(button|a|input|select|textarea|details)/i.test(text.substring(Math.max(0, match.index - 50), match.index));
        if (isInteractive) {
            const hasFocusState = classes.some(c => c.startsWith('focus:'));
            if (!hasFocusState) {
                const startPos = document.positionAt(match.index + fullMatch.indexOf(classValue));
                const endPos = document.positionAt(match.index + fullMatch.indexOf(classValue) + classValue.length);
                const range = new vscode.Range(startPos, endPos);

                const diagnostic = new vscode.Diagnostic(
                    range,
                    `Interactive element missing focus state (e.g., focus:ring or focus:outline-none).`,
                    vscode.DiagnosticSeverity.Information
                );
                diagnostic.code = 'missing-focus';
                diagnostic.source = 'Tailwind A11y';
                diagnostics.push(diagnostic);
            }
        }

        // 3. Font-Scaling Issues (text-xs is often too small)
        const smallTextClass = classes.find(c => c === 'text-xs');
        if (smallTextClass) {
            const startPos = document.positionAt(match.index + fullMatch.indexOf(classValue));
            const endPos = document.positionAt(match.index + fullMatch.indexOf(classValue) + classValue.length);
            const range = new vscode.Range(startPos, endPos);

            const diagnostic = new vscode.Diagnostic(
                range,
                `Font size 'text-xs' (12px) may be too small for some users. Consider using 'text-sm' (14px) or larger.`,
                vscode.DiagnosticSeverity.Information
            );
            diagnostic.code = 'small-font';
            diagnostic.source = 'Tailwind A11y';
            diagnostics.push(diagnostic);
        }
    }

    collection.set(document.uri, diagnostics);
}

class TailwindA11yQuickFixProvider implements vscode.CodeActionProvider {
    provideCodeActions(document: vscode.TextDocument, range: vscode.Range | vscode.Selection, context: vscode.CodeActionContext): vscode.CodeAction[] {
        const diagnostics = context.diagnostics.filter(d => d.source === 'Tailwind A11y');
        const actions: vscode.CodeAction[] = [];

        for (const diagnostic of diagnostics) {
            if (diagnostic.code === 'contrast-issue') {
                const classesMatch = document.getText(diagnostic.range);
                const classes = classesMatch.split(/\s+/);
                const bgClass = classes.find(c => c.startsWith('bg-') && !c.includes(':'));
                const textClass = classes.find(c => c.startsWith('text-') && !c.includes(':') && !c.match(/text-(xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl)/));

                if (textClass) {
                    const bgColor = bgClass ? resolveTailwindColor(bgClass.replace('bg-', '')) : '#ffffff';
                    const suggestedColor = getClosestCompliantColor(bgClass ? bgClass.replace('bg-', '') : 'white', textClass.replace('text-', ''));

                    if (suggestedColor) {
                        const action = new vscode.CodeAction(`Change text color to ${suggestedColor.name} for WCAG compliance`, vscode.CodeActionKind.QuickFix);
                        const newClasses = classes.map(c => c === textClass ? `text-${suggestedColor.name}` : c).join(' ');
                        action.edit = new vscode.WorkspaceEdit();
                        action.edit.replace(document.uri, diagnostic.range, newClasses);
                        actions.push(action);
                    }
                }
            }
            
            if (diagnostic.code === 'missing-focus') {
                 const action = new vscode.CodeAction(`Add focus:ring-2 focus:ring-blue-500`, vscode.CodeActionKind.QuickFix);
                 const existingClasses = document.getText(diagnostic.range);
                 action.edit = new vscode.WorkspaceEdit();
                 action.edit.replace(document.uri, diagnostic.range, `${existingClasses} focus:outline-none focus:ring-2 focus:ring-blue-500`);
                 actions.push(action);
            }

            if (diagnostic.code === 'small-font') {
                const action = new vscode.CodeAction(`Change to text-sm`, vscode.CodeActionKind.QuickFix);
                const existingClasses = document.getText(diagnostic.range);
                action.edit = new vscode.WorkspaceEdit();
                action.edit.replace(document.uri, diagnostic.range, existingClasses.replace('text-xs', 'text-sm'));
                actions.push(action);
            }
        }

        return actions;
    }
}
