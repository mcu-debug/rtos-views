import * as assert from 'assert';
import type * as vscode from 'vscode';
import { RTOSZEPHYR } from '../../rtos/rtos-zephyr';

suite('Zephyr thread status and priority', () => {
    const worker = '0x20000250';
    const idle = '0x200008b0';
    const priorityExpr = `(int)((struct k_thread *)${worker})->base.prio`;

    function fixture() {
        const values = new Map<string, string>([
            ['_kernel', '{...}'],
            ['_kernel.threads', worker],
            ['_kernel.cpus[0].current', worker],
            ['_kernel.cpus[0].idle_thread', idle],
            [priorityExpr, '5'],
        ]);
        const variable = (name: string, value: string, variablesReference = 0) => ({ name, value, variablesReference });
        const workerBase = [variable('thread_state', '2'), variable('<anonymous union>', '{...}', 6)];
        const children = new Map([
            [1, [variable('threads', worker, 2)]],
            [2, [variable('base', '{...}', 3), variable('callee_saved', '{...}'), variable('next_thread', idle, 4)]],
            [3, workerBase],
            [4, [variable('base', '{...}', 5), variable('callee_saved', '{...}'), variable('next_thread', '0x0')]],
            [5, [variable('thread_state', '0'), variable('prio', '15')]],
        ]);
        const references = new Map([['_kernel', 1], ['_kernel.threads', 2]]);
        const evaluations: string[] = [];
        const session = {
            configuration: {},
            async customRequest(command: string, args: { expression: string; variablesReference: number }) {
                if (command === 'variables') {
                    return { variables: children.get(args.variablesReference) };
                }
                assert.strictEqual(command, 'evaluate');
                evaluations.push(args.expression);
                const result = values.get(args.expression);
                if (result === undefined) {
                    throw new Error(`Unavailable expression: ${args.expression}`);
                }
                return { result, variablesReference: references.get(args.expression) ?? 0 };
            },
        } as unknown as vscode.DebugSession;
        const provider = new RTOSZEPHYR(session);
        async function rows() {
            await provider.tryDetect(1);
            await provider.refresh(1);
            const html = provider.getHTML().html;
            // Read status and priority in rendered row order, including empty cells.
            return Array.from(html.matchAll(/threads-cell-(?:status|priority)[^"]*"[^>]*>(.*?)<\/vscode-data-grid-cell>/g),
                match => match[1].replace(/<[^>]*>/g, '').trim());
        }
        return { values, workerBase, evaluations, rows };
    }

    test('resolves a nested priority and identifies idle by address across stops', async () => {
        const { values, rows } = fixture();
        assert.deepStrictEqual(await rows(), ['RUNNING', '5', 'READY', '']);
        values.set('_kernel.cpus[0].current', idle);
        values.set(priorityExpr, '-7');
        assert.deepStrictEqual(await rows(), ['PEND Unknown', '-7', 'RUNNING', '']);
    });

    test('uses a direct priority without evaluating another expression', async () => {
        const { workerBase, evaluations, rows } = fixture();
        const prio = { name: 'prio', value: '0', variablesReference: 0 };
        workerBase.push(prio);
        assert.deepStrictEqual(await rows(), ['RUNNING', '0', 'READY', '']);
        prio.value = '0xff';
        assert.deepStrictEqual(await rows(), ['RUNNING', '-1', 'READY', '']);
        assert.ok(!evaluations.some(expr => expr.endsWith('->base.prio')));
    });

    test('keeps other thread data when optional expressions are unavailable', async () => {
        const { values, rows } = fixture();
        values.delete('_kernel.cpus[0].idle_thread');
        values.delete(priorityExpr);
        assert.deepStrictEqual(await rows(), ['RUNNING', '???', '???', '15']);
    });
});
