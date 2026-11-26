"use strict";
/**
 * Classify a file's role from its path, extracted symbols and framework hints,
 * and turn that into a one-line purpose when the file has no doc comment.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.detectRole = detectRole;
exports.describePurpose = describePurpose;
function baseName(filePath) {
    const b = filePath.split('/').pop() ?? filePath;
    return b.replace(/\.d\.ts$/, '').replace(/\.[^.]+$/, '');
}
function testSubject(filePath) {
    return baseName(filePath)
        .replace(/[._-](test|spec|e2e)$/i, '')
        .replace(/_test$/, '')
        .replace(/^test_/, '');
}
function detectRole(f) {
    const p = f.filePath.toLowerCase();
    const base = baseName(p);
    const hints = new Set(f.hints);
    if (/(^|\/)(__tests__|tests?|spec|e2e|integration_test)\//.test(p) ||
        /[._-](test|spec|e2e)\.[a-z]+$/.test(p) ||
        /_test\.(go|dart|py)$/.test(p) ||
        /(^|\/)test_[^/]+\.py$/.test(p) ||
        /(^|\/)conftest\.py$/.test(p)) {
        return 'test';
    }
    if (/(^|\/)(migrations?|alembic\/versions)\//.test(p))
        return 'migration';
    if (/\.config\.[cm]?[jt]s$/.test(p) ||
        /(^|\/)(config|settings|configuration)\.[a-z]+$/.test(p) ||
        /(^|\/)\.?[\w-]+rc\.[cm]?[jt]s$/.test(p)) {
        return 'config';
    }
    if (p.endsWith('.d.ts'))
        return 'types';
    if (hints.has('reexport-only') || (/(^|\/)(index\.[cm]?[jt]sx?|__init__\.py)$/.test(p) && f.functions.length === 0 && f.imports.length > 0 && f.exports.length > 0)) {
        return 'barrel';
    }
    if (f.apiUsage.includes('next_route') || f.apiUsage.includes('next_api'))
        return 'route';
    if (/(^|\/)app\/(.+\/)?page\.[jt]sx?$/.test(p) || /(^|\/)pages\/(?!api\/).+\.[jt]sx?$/.test(p))
        return 'page';
    if (/(^|\/)app\/(.+\/)?layout\.[jt]sx?$/.test(p))
        return 'layout';
    if (/(^|\/)middleware\.[jt]s$/.test(p))
        return 'middleware';
    if (hints.has('shebang') || /(^|\/)(bin|commands?)\/[^/]+$/.test(p) || /(^|\/)cli\.[cm]?[jt]s$/.test(p)) {
        return 'cli';
    }
    if (hints.has('main') ||
        hints.has('main-guard') ||
        /(^|\/)(__main__\.py|main\.(go|dart|py|[jt]sx?)|server\.[jt]s|app\.py|manage\.py)$/.test(p)) {
        return 'entrypoint';
    }
    if (f.language === 'Dart') {
        if (/(^|\/)(screens?|pages?|views?)\//.test(p) || /_(screen|page|view)$/.test(base))
            return 'screen';
        if (f.apiUsage.includes('flutter:bloc') && /(bloc|cubit)/.test(base))
            return 'state';
        if (/(provider|notifier|controller|cubit|bloc|store)$/.test(base))
            return 'state';
        if (/(repo|repository)$/.test(base) || /(^|\/)repositor(y|ies)\//.test(p))
            return 'repository';
        if (/(service|api|client)s?$/.test(base) || /(^|\/)services?\//.test(p))
            return 'service';
        if (/(^|\/)models?\//.test(p) || f.apiUsage.includes('dart:json_model'))
            return 'model';
        if (f.apiUsage.some((a) => a.endsWith('Widget')))
            return 'widget';
    }
    const exported = f.exports.filter((e) => e !== 'default');
    if (/^use[A-Z]/.test(exported[0] ?? '') || /^use[A-Z-]/.test(baseName(f.filePath)))
        return 'hook';
    if (hints.has('jsx') && (exported.some((e) => /^[A-Z]/.test(e)) || f.exports.includes('default'))) {
        return 'component';
    }
    if (/(^|\/)(models?|entities|schemas?)\//.test(p) || /(model|entity|schema)s?$/.test(base))
        return 'model';
    if (/(^|\/)controllers?\//.test(p) || /controller$/.test(base))
        return 'controller';
    if (/(^|\/)(routes?|routers?|handlers?|api)\//.test(p) || /(route|router|handler)s?$/.test(base))
        return 'route';
    if (/(^|\/)repositor(y|ies)\//.test(p) || /repo(sitory)?$/.test(base))
        return 'repository';
    if (/(^|\/)services?\//.test(p) || /service$/.test(base))
        return 'service';
    if (/(^|\/)(scripts?|tools)\//.test(p))
        return 'script';
    if (/(^|\/)(utils?|helpers?|lib\/utils?|common)\//.test(p) || /(util|utils|helpers?)$/.test(base))
        return 'util';
    if (/(^|\/)types?\.[cm]?ts$/.test(p) || (/(^|\/)types\//.test(p) && f.functions.length === 0))
        return 'types';
    return 'module';
}
function list(names, max = 3) {
    const shown = names.slice(0, max).map((n) => `\`${n}\``).join(', ');
    return names.length > max ? `${shown} +${names.length - max} more` : shown;
}
const ROLE_PHRASE = {
    config: 'Configuration',
    types: 'Type definitions',
    entrypoint: 'Entry point',
    cli: 'CLI command / entry',
    middleware: 'Request middleware',
    model: 'Data model',
    migration: 'Database migration',
    repository: 'Data repository',
    service: 'Service',
    controller: 'Controller',
    util: 'Utilities',
    script: 'Script',
    state: 'State management',
    screen: 'Screen',
    widget: 'Widget',
};
/** One-line purpose derived from structure (used when there's no doc comment / LLM). */
function describePurpose(role, f) {
    const exported = f.exports.filter((e) => e !== 'default');
    const symbols = exported.length ? exported : f.functions.filter((fn) => !fn.includes('.'));
    switch (role) {
        case 'test':
            return `Tests for \`${testSubject(f.filePath)}\``;
        case 'barrel':
            return `Barrel file re-exporting ${f.imports.length} module${f.imports.length === 1 ? '' : 's'}`;
        case 'route': {
            const verbs = f.exports.filter((e) => /^(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)$/.test(e));
            if (verbs.length)
                return `HTTP route handler (${verbs.join(', ')})`;
            return symbols.length ? `HTTP routes / handlers: ${list(symbols)}` : 'HTTP routes / handlers';
        }
        case 'page':
            return `Page${symbols.length ? ` component ${list(symbols, 1)}` : ''}`;
        case 'layout':
            return 'Layout component';
        case 'component':
            return `${f.apiUsage.includes('react') || f.hints.includes('jsx') ? 'React component' : 'Component'}${symbols.length > 1 ? 's' : ''} ${list(symbols.length ? symbols : ['default'])}`;
        case 'hook':
            return `React hook ${list(symbols)}`;
        default: {
            const phrase = ROLE_PHRASE[role] ?? `${f.language} module`;
            if (f.language === 'Dart' && (role === 'widget' || role === 'screen')) {
                const kind = f.apiUsage.find((a) => a.endsWith('Widget'))?.replace(/^\w+:/, '');
                return `Flutter ${role}${kind ? ` (${kind})` : ''} ${list(symbols, 2)}`.trim();
            }
            if (symbols.length)
                return `${phrase}: ${list(symbols)}`;
            return phrase;
        }
    }
}
//# sourceMappingURL=fileRole.js.map