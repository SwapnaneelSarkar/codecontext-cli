import { type GenerateResult, type RunGenerateOptions } from '../pipeline/runGenerate';
export declare function printReport(r: GenerateResult, label: string): void;
export declare function runGenerateWithUi(opts: Omit<RunGenerateOptions, 'onProgress' | 'onNotice' | 'confirmCost'>, label: {
    start: string;
    done: string;
    failed: string;
}): Promise<void>;
//# sourceMappingURL=generateUi.d.ts.map