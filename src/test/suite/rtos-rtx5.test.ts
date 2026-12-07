/* eslint-disable @typescript-eslint/naming-convention */
import * as assert from 'assert';
import type { DebugSession } from 'vscode';
import type { DebugProtocol } from '@vscode/debugprotocol';
import { RTOSBase } from '../../rtos/rtos-common';
import { RTOSRTX5 } from '../../rtos/rtos-rtx5';

const base = 0x2000;
const magic = 0xe25a2ea5;
type Scalar = number | string;

class RtxTarget {
    readonly thread = { id: 0xf1, name: '"worker"', state: 1, priority: 24, thread_addr: 0x401,
        stack_mem: base, sp: base + 64, stack_size: 128 };
    readonly config = { flags: 4 };
    readonly symbols: Record<string, Scalar | Record<string, Scalar>> = {
        osRtxConfig: this.config,
        osRtxInfo: '{}',
        '(const char*)(osRtxInfo.os_id)': '0x8000 "RTX5"',
        '(uint32_t)(osRtxInfo.version)': 50090000,
        '(uint8_t)(osRtxInfo.kernel.state)': 2,
        'osRtxInfo.mpi': { thread: 0 },
        'osRtxInfo.mem': { common: 0 },
        'osRtxInfo.thread.idle': 0x1000,
        'osRtxInfo.timer.thread': 0,
        'osRtxInfo.thread.run.curr': 0,
        'osRtxInfo.thread.ready.thread_list': 0,
        'osRtxInfo.thread.delay_list': 0,
        'osRtxInfo.thread.wait_list': 0,
        'sizeof(osRtxThread_t)': 80,
        '*(osRtxThread_t *)0x00001000': this.thread,
        '$xpsr': '[ Z C GE=0 EXC=0 T ]',
        '($xpsr & 0x1ff)': 0,
        '$psp': 0,
    };
    readonly reads: number[] = [];
    readonly tcbReads: number[] = [];
    readonly scopes: DebugProtocol.Scope[] = [];
    readonly registerGroups = new Map<number, DebugProtocol.Variable[]>();
    readonly registerExpressions: string[] = [];
    rejectHexFormat = false;
    private readonly unexpected: string[] = [];
    memory = Buffer.alloc(256);
    memoryBase = base;
    private readonly viewer = new RTOSRTX5(this as unknown as DebugSession);

    constructor() {
        this.memory.writeUInt32LE(magic);
        this.memory.fill(0xcc, 4, 7);
    }

    async customRequest(command: string, args: any) {
        if (this.rejectHexFormat && args.format?.hex) {
            throw new Error('Value formatting is unsupported');
        }
        if (command === 'scopes') {
            return { scopes: this.scopes };
        }
        if (command === 'readMemory') {
            this.reads.push(args.count);
            const offset = Number(args.memoryReference) - this.memoryBase;
            return { address: args.memoryReference, data: this.memory.subarray(offset, offset + args.count).toString('base64') };
        }
        if (command === 'variables') {
            const registers = this.registerGroups.get(args.variablesReference);
            if (registers) {
                assert.strictEqual(args.format?.hex, this.rejectHexFormat ? undefined : true);
                return { variables: registers };
            }
            const fields = Object.values(this.symbols)[args.variablesReference - 1];
            if (fields === this.config) {
                // A refresh must wait for the flags before inspecting any thread.
                await new Promise<void>(resolve => setImmediate(resolve));
            }
            return { variables: Object.entries(fields).map(([name, value]) =>
                ({ name, value: String(value), variablesReference: 0 })) };
        }
        assert.strictEqual(command, 'evaluate');
        if (args.expression.includes('$')) {
            this.registerExpressions.push(args.expression);
        }
        const tcb = /^\*\(osRtxThread_t \*\)(0x[\da-f]+)$/i.exec(args.expression);
        if (tcb) {
            this.tcbReads.push(Number(tcb[1]));
        }
        const value = this.symbols[args.expression];
        if (value === undefined) {
            if (args.expression !== 'os_cb_sections' && args.expression !== 'TZ_InitContextSystem_S' && !args.expression.includes('$')) {
                this.unexpected.push(args.expression);
            }
            throw new Error(`Unknown expression: ${args.expression}`);
        }
        return typeof value === 'object'
            ? { result: '{...}', variablesReference: Object.keys(this.symbols).indexOf(args.expression) + 1 }
            : { result: String(value), variablesReference: 0 };
    }

    async render() {
        await this.viewer.tryDetect(1);
        assert.strictEqual(this.viewer.status, 'initialized');
        await this.viewer.refresh(1);
        assert.deepStrictEqual(this.unexpected, []);
        return this.viewer.getHTML().html;
    }
}

suite('RTX5 provider', () => {
    let target: RtxTarget;
    let previousDisablePeaks: boolean;
    setup(() => {
        target = new RtxTarget();
        previousDisablePeaks = RTOSBase.disableStackPeaks;
        RTOSBase.disableStackPeaks = false;
    });
    teardown(() => { RTOSBase.disableStackPeaks = previousDisablePeaks; });

    test('counts each fill byte after the reserved magic word and truncates percentages', async () => {
        const html = await target.render();
        assert.match(html, /50 % \(64 \/ 128\)/);
        assert.match(html, /97 % \(125\)/);
        assert.match(html, /Top: 0x00002080/);
        assert.match(html, /Limit: 0x00002000/);
        assert.deepStrictEqual(target.reads, [64]);
        target.memory.fill(0xcc, 4);
        assert.match(await target.render(), /53 % \(68\)/); // All fill intact up to SP.
        target.thread.stack_size = 400;
        target.thread.sp = base + 168;
        assert.match(await target.render(), /58 % \(232 \/ 400\)/);
    });

    test('distinguishes exhausted fill from a missing magic word', async () => {
        target.memory.fill(0, 4);
        let html = await target.render();
        assert.match(html, /100 % \(128\)/);
        assert.doesNotMatch(html, /Stack Overrun/);
        for (const word of [0, 0xcccccccc]) {
            target.memory.writeUInt32LE(word);
            html = await target.render();
            assert.match(html, /100 % \(128\)/);
            assert.match(html, /Stack Overrun/);
        }
    });

    test('skips the magic and fill reads when watermarks or viewer peaks are disabled', async () => {
        target.config.flags = 2; // OS_STACK_CHECK alone does not enable the scan.
        assert.match(await target.render(), /50 % \(64 \/ 128\)/);
        target.config.flags = 6;
        RTOSBase.disableStackPeaks = true;
        assert.match(await target.render(), /50 % \(64 \/ 128\)/);
        assert.deepStrictEqual(target.reads, []);
    });

    test('falls back to current use after a short read and skips the scan at 64 KiB', async () => {
        target.memory = target.memory.subarray(0, 3);
        assert.match(await target.render(), /50 % \(64\)/);
        target.thread.stack_size = 65536;
        assert.match(await target.render(), /99 % \(65472\)/);
        assert.deepStrictEqual(target.reads, [64]);
    });

    test('validates both stack boundaries before reading memory', async () => {
        target.thread.sp = base;
        assert.match(await target.render(), /100 % \(128\) — Stack Overrun/);
        target.thread.sp = base - 4;
        const overrun = await target.render();
        assert.match(overrun, /103 % \(132 \/ 128\)/);
        assert.match(overrun, /103 % \(132\) — Stack Overrun/);
        target.thread.sp = base + 132;
        const html = await target.render();
        assert.match(html, /unknown/);
        assert.doesNotMatch(html, /-4 \/ 128/);
        assert.deepStrictEqual(target.reads, []);
    });

    test('selects the running PSP and keeps current use unknown in system exceptions', async () => {
        target.thread.state = 2;
        const saved = await target.render(); // PSP is zero, use saved SP.
        assert.match(saved, /50 % \(64 \/ 128\)/);
        assert.match(saved, /0x00002040 \(saved\)/);
        target.symbols.$psp = base + 104;
        assert.match(await target.render(), /18 % \(24 \/ 128\)/);
        target.symbols['($xpsr & 0x1ff)'] = 16;
        assert.match(await target.render(), /18 % \(24 \/ 128\)/);
        target.symbols['($xpsr & 0x1ff)'] = '<unavailable>';
        assert.match(await target.render(), /50 % \(64 \/ 128\)/);
        target.symbols['($xpsr & 0x1ff)'] = 11;
        const html = await target.render();
        assert.match(html, /unknown/);
        assert.doesNotMatch(html, /\(saved\)/);
        assert.match(html, /97 % \(125\)/);
        assert.doesNotMatch(html, /50 % \(64 \/ 128\)/);
        assert.deepStrictEqual(target.reads, [64, 104, 104, 64, 64]);
    });

    test('reads a nested DAP register scope and refreshes the PSP without GDB expressions', async () => {
        target.thread.state = 2;
        delete target.symbols['($xpsr & 0x1ff)'];
        delete target.symbols.$psp;
        target.scopes.push({ name: 'CPU', presentationHint: 'registers', variablesReference: 900, expensive: true });
        target.registerGroups.set(900, [{ name: 'Core', value: '', variablesReference: 901 }]);
        const psp = { name: 'PSP', value: '0x2068 <stack>', variablesReference: 0 };
        target.registerGroups.set(901, [
            { name: 'xPSR', value: '0x61000000', variablesReference: 902 },
            psp,
        ]);
        let html = await target.render();
        assert.match(html, /0x00002068</);
        assert.match(html, /18 % \(24 \/ 128\)/);
        assert.doesNotMatch(html, /\(saved\)/);

        psp.value = '8272'; // 0x2050 at the next halt.
        target.rejectHexFormat = true;
        html = await target.render();
        assert.match(html, /37 % \(48 \/ 128\)/);
        assert.deepStrictEqual(target.registerExpressions, []);
    });

    test('uses the adapter evaluateName and selects the non-secure PSP for TrustZone', async () => {
        target.thread.state = 2;
        target.symbols.TZ_InitContextSystem_S = 1;
        target.scopes.push({ name: 'Core Registers', variablesReference: 900, expensive: true });
        target.registerGroups.set(900, [
            { name: 'XPSR', value: '[ EXC=0 T ]', variablesReference: 0, evaluateName: 'CPU.status' },
            { name: 'PSP', value: '0x2010', variablesReference: 0 },
            { name: 'PSP_NS', value: '0x2068', variablesReference: 0 },
        ]);
        target.symbols['CPU.status'] = '0x01000010';
        assert.match(await target.render(), /18 % \(24 \/ 128\)/);
        target.symbols['CPU.status'] = '0x0100000b';
        target.rejectHexFormat = true;
        assert.doesNotMatch(await target.render(), /18 % \(24 \/ 128\)/);
        assert.deepStrictEqual(target.registerExpressions, []);
    });

    test('labels the saved SP when neither the scope nor expressions supply a numeric PSP', async () => {
        target.thread.state = 2;
        delete target.symbols.$psp;
        target.scopes.push({ name: 'Registers', variablesReference: 900, expensive: true });
        const psp = { name: 'PSP', value: '0x2068oops', variablesReference: 0 };
        target.registerGroups.set(900, [
            { name: 'xPSR', value: '0x01000000', variablesReference: 0 },
            psp,
        ]);
        for (const bad of ['0x2068oops', '0x100000001', '[ SPSEL ]']) {
            psp.value = bad;
            const html = await target.render();
            assert.match(html, /0x00002040 \(saved\)/);
            assert.match(html, /50 % \(64 \/ 128\)/);
        }
        assert.deepStrictEqual(new Set(target.registerExpressions), new Set(['$psp']));
    });

    test('keeps separate TCBs that share an entry point and skips an invalid TCB before scanning', async () => {
        const second = { ...target.thread, name: '"second worker"', stack_mem: base + 128, sp: base + 128 + 24 };
        target.symbols['osRtxInfo.timer.thread'] = 0x1100;
        target.symbols['*(osRtxThread_t *)0x00001100'] = second;
        target.memory.writeUInt32LE(magic, 128);
        let html = await target.render();
        assert.match(html, /0x00001000/);
        assert.match(html, /0x00001100/);
        assert.match(html, /second worker/);
        assert.match(html, /81 % \(104 \/ 128\)/);
        second.id = 0;
        html = await target.render();
        assert.doesNotMatch(html, /second worker/);
        assert.deepStrictEqual(target.reads, [64, 24, 64]);
    });

    test('deduplicates TCB addresses and reads only allocated control blocks inside the common pool', async () => {
        // The linker section, object pool, idle pointer and ready list all reference the first TCB.
        target.symbols['*(osRtxThread_t *)0x00001050'] = { ...target.thread, name: '"MPI worker"' };
        target.symbols['osRtxInfo.thread.ready.thread_list'] = 0x1000;
        target.symbols.os_cb_sections = { start: 0x1000, end: 0x1050 };
        target.symbols['osRtxInfo.mpi'] = { thread: 0x3000 };
        target.symbols['*(osRtxMpInfo_t *)0x00003000'] = {
            block_base: 0x1000, block_lim: 0x10a0, block_size: 80, max_blocks: 2,
        };
        target.symbols['osRtxInfo.mem'] = { common: 0x5000 };
        target.symbols['*(uint32_t *)0x00005000'] = 192;
        target.symbols['*(uint32_t (*)[3])(0x00005008)'] = { next: 0x5060, info: 88 | 1, id: 0xf1 };
        target.symbols['*(uint32_t (*)[3])(0x00005060)'] = { next: 0x50b8, info: 0, id: 0xf1 };
        target.symbols['*(osRtxThread_t *)0x00005010'] = { ...target.thread, name: '"pooled worker"' };
        const html = await target.render();
        assert.match(html, /0x00005010/);
        assert.match(html, /pooled worker/);
        assert.match(html, /MPI worker/);
        assert.deepStrictEqual(target.tcbReads.sort((a, b) => a - b), [0x1000, 0x1050, 0x5010]);
        assert.deepStrictEqual(target.reads, [64, 64, 64]);
    });

    test('follows scheduler links for external TCBs, including intersecting and cyclic lists', async () => {
        const run = 0x30001000, ready = 0x30001100, shared = 0x30001200, delay = 0x30001300;
        const wait = 0x30001400, waitNext = 0x30001500;
        target.memoryBase = 0xc0002000;
        target.memory = Buffer.alloc(6 * target.thread.stack_size);
        let stackBase = target.memoryBase;
        const add = (address: number, state: number, threadNext = 0, delayNext = 0) => {
            const offset = stackBase - target.memoryBase;
            target.memory.writeUInt32LE(magic, offset);
            target.memory.fill(0xcc, offset + 4, offset + 7);
            target.symbols[`*(osRtxThread_t *)0x${address.toString(16)}`] = {
                ...target.thread, state, thread_next: threadNext, delay_next: delayNext,
                stack_mem: stackBase, sp: stackBase + 64,
            };
            stackBase += target.thread.stack_size;
        };
        add(run, 2);
        add(ready, 1, shared);
        add(shared, 1, ready, delay);
        add(delay, 0x13);
        add(wait, 0x33, 0, waitNext);
        add(waitNext, 0x33);
        target.symbols['osRtxInfo.thread.idle'] = 0;
        target.symbols['osRtxInfo.thread.run.curr'] = run;
        target.symbols['osRtxInfo.thread.ready.thread_list'] = ready;
        target.symbols['osRtxInfo.thread.delay_list'] = shared;
        target.symbols['osRtxInfo.thread.wait_list'] = wait;
        const expected = [run, ready, shared, delay, wait, waitNext];
        const html = await target.render();
        assert.strictEqual(html.match(/97 % \(125\)/g)?.length, expected.length); // Three fill bytes per external stack.
        for (const address of expected) {
            assert.strictEqual(html.split(`0x${address.toString(16)}`).length - 1, 1);
        }
        assert.deepStrictEqual(target.tcbReads.sort((a, b) => a - b), expected);

        target.symbols['osRtxInfo.thread.wait_list'] = 0;
        assert.doesNotMatch(await target.render(), /0x30001400|0x30001500/);
    });

    test('renders fallback cells when the adapter omits name and priority', async () => {
        const { name: _name, priority: _priority, ...partial } = target.thread;
        target.symbols['*(osRtxThread_t *)0x00001000'] = partial;
        const html = await target.render();
        assert.match(html, /&lt;OS Idle&gt;/);
        assert.match(html, /threads-cell-priority[^>]*>unknown</);
    });

    test('clears rows for inactive and error states before a subsequent failed refresh', async () => {
        const state = '(uint8_t)(osRtxInfo.kernel.state)';
        for (const inactive of [0, 5]) {
            target.symbols[state] = 2;
            assert.match(await target.render(), /worker/);
            target.tcbReads.length = 0;
            target.symbols[state] = inactive;
            assert.match(await target.render(), /No RTX5 threads detected/);
            assert.deepStrictEqual(target.tcbReads, []);
            target.symbols[state] = 255;
            const stale = await target.render();
            assert.match(stale, /Unable to collect/);
            assert.doesNotMatch(stale, /worker/);
        }
    });

    test('completes and retries refresh after an unsupported kernel version', async () => {
        target.symbols['(uint32_t)(osRtxInfo.version)'] = 0;
        assert.match(await target.render(), /Unable to collect/);
        assert.deepStrictEqual(target.reads, []);
        target.symbols['(uint32_t)(osRtxInfo.version)'] = 50090000;
        assert.match(await target.render(), /97 % \(125\)/);
    });
});
