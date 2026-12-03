/* eslint-disable @typescript-eslint/naming-convention */
import * as assert from 'assert';
import type { DebugSession } from 'vscode';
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
        'sizeof(osRtxThread_t)': 80,
        '*(osRtxThread_t *)0x00001000': this.thread,
        '$xpsr': 0,
        '$psp': 0,
    };
    readonly reads: number[] = [];
    private readonly unexpected: string[] = [];
    memory = Buffer.alloc(256);
    private readonly viewer = new RTOSRTX5(this as unknown as DebugSession);

    constructor() {
        this.memory.writeUInt32LE(magic);
        this.memory.fill(0xcc, 4, 7);
    }

    async customRequest(command: string, args: any) {
        if (command === 'readMemory') {
            this.reads.push(args.count);
            const offset = Number(args.memoryReference) - base;
            return { address: args.memoryReference, data: this.memory.subarray(offset, offset + args.count).toString('base64') };
        }
        if (command === 'variables') {
            const fields = Object.values(this.symbols)[args.variablesReference - 1];
            if (fields === this.config) {
                // A refresh must wait for the flags before inspecting any thread.
                await new Promise<void>(resolve => setImmediate(resolve));
            }
            return { variables: Object.entries(fields).map(([name, value]) =>
                ({ name, value: String(value), variablesReference: 0 })) };
        }
        assert.strictEqual(command, 'evaluate');
        const value = this.symbols[args.expression];
        if (value === undefined) {
            if (args.expression !== 'os_cb_sections' && args.expression !== 'TZ_InitContextSystem_S') {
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
        for (const sp of [base, base - 4]) {
            target.thread.sp = sp;
            assert.match(await target.render(), /Stack Overrun/);
        }
        target.thread.sp = base + 132;
        const html = await target.render();
        assert.match(html, /unknown/);
        assert.doesNotMatch(html, /-4 \/ 128/);
        assert.deepStrictEqual(target.reads, []);
    });

    test('selects the running PSP and keeps current use unknown in system exceptions', async () => {
        target.thread.state = 2;
        assert.match(await target.render(), /50 % \(64 \/ 128\)/); // PSP is zero, use saved SP.
        target.symbols.$psp = base + 104;
        assert.match(await target.render(), /18 % \(24 \/ 128\)/);
        target.symbols.$xpsr = 11;
        const html = await target.render();
        assert.match(html, /unknown/);
        assert.match(html, /97 % \(125\)/);
        assert.doesNotMatch(html, /50 % \(64 \/ 128\)/);
        assert.deepStrictEqual(target.reads, [64, 104, 64]);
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
        // The linker section, object pool and idle pointer all reference the first TCB.
        target.symbols['((osRtxThread_t *)0x00001000)[0]'] = target.thread;
        target.symbols['(osRtxThread_t*)0x00001000'] = target.thread;
        target.symbols['(osRtxThread_t*)0x00001050'] = { ...target.thread, name: '"MPI worker"' };
        target.symbols.os_cb_sections = { start: 0x1000, end: 0x1050 };
        target.symbols['osRtxInfo.mpi'] = { thread: 0x3000 };
        target.symbols['osRtxInfo.mpi.thread'] = {
            block_base: 0x1000, block_lim: 0x10a0, block_size: 80, max_blocks: 2,
        };
        target.symbols['osRtxInfo.mem'] = { common: 0x5000 };
        target.symbols['*(uint32_t *)0x00005000'] = 192;
        target.symbols['*(uint32_t (*)[3])(0x00005008)'] = { next: 0x5060, info: 88 | 1, id: 0xf1 };
        target.symbols['*(uint32_t (*)[3])(0x00005060)'] = { next: 0x50b8, info: 0, id: 0xf1 };
        target.symbols['(osRtxThread_t *)0x00005010'] = { ...target.thread, name: '"pooled worker"' };
        const html = await target.render();
        assert.match(html, /0x00005010/);
        assert.match(html, /pooled worker/);
        assert.match(html, /MPI worker/);
        assert.deepStrictEqual(target.reads, [64, 64, 64]);
    });

    test('completes and retries refresh after an unsupported kernel version', async () => {
        target.symbols['(uint32_t)(osRtxInfo.version)'] = 0;
        assert.match(await target.render(), /Unable to collect/);
        assert.deepStrictEqual(target.reads, []);
        target.symbols['(uint32_t)(osRtxInfo.version)'] = 50090000;
        assert.match(await target.render(), /97 % \(125\)/);
    });
});
