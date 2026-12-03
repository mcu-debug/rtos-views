/********************************************************************************
 * Copyright (C) 2025 Arm Limited and others.
 *
 * This program and the accompanying materials are made available under the
 * terms of the MIT License as outlined in the LICENSE File
 ********************************************************************************/

/* eslint-disable @typescript-eslint/naming-convention */
import * as vscode from 'vscode';
import { DebugProtocol } from '@vscode/debugprotocol';
import * as RTOSCommon from './rtos-common';

function fieldNumber(fields: DebugProtocol.Variable[] | undefined, name: string): number {
    return parseInt(fields?.find(field => field.name === name)?.value ?? '');
}

function isWordAddress(address: number): boolean {
    return address > 0 && address <= 0xFFFFFFFF && address % 4 === 0;
}

const KernelState = new Map<number, { name: string; info: string }>([
    [0, { name: 'osKernelInactive', info: 'Inactive' }],
    [1, { name: 'osKernelReady', info: 'Ready' }],
    [2, { name: 'osKernelRunning', info: 'Running' }],
    [3, { name: 'osKernelLocked', info: 'Locked' }],
    [4, { name: 'osKernelSuspended', info: 'Suspended' }],
    [5, { name: 'osKernelError', info: 'Error' }],
]);

const ThreadState = new Map<number, { name: string; isRunning: boolean }>([
    [0x00, { name: 'Inactive', isRunning: false }],
    [0x01, { name: 'Ready', isRunning: false }],
    [0x02, { name: 'Running', isRunning: true }],
    [0x03, { name: 'Blocked', isRunning: false }],
    [0x04, { name: 'Terminated', isRunning: false }],
    [0x13, { name: 'Waiting Delay', isRunning: false }],
    [0x23, { name: 'Waiting Join', isRunning: false }],
    [0x33, { name: 'Waiting Thread Flags', isRunning: false }],
    [0x43, { name: 'Waiting Event Flags', isRunning: false }],
    [0x53, { name: 'Waiting Mutex', isRunning: false }],
    [0x63, { name: 'Waiting Semaphore', isRunning: false }],
    [0x73, { name: 'Waiting Memory Pool', isRunning: false }],
    [0x83, { name: 'Waiting Message Get', isRunning: false }],
    [0x93, { name: 'Waiting Message Put', isRunning: false }],
    [0xff, { name: 'Error', isRunning: false }],
]);

const ThreadPriorityMap = new Map<number, { name: string, info: string }>([
    [0, { name: 'osPriorityNone', info: 'No priority assigned' }],
    [1, { name: 'osPriorityIdle', info: 'Idle thread priority' }],
    [8, { name: 'osPriorityLow', info: 'Lowest user thread priority' }],
    [9, { name: 'osPriorityLow1', info: 'Low priority +1' }],
    [10, { name: 'osPriorityLow2', info: 'Low priority +2' }],
    [11, { name: 'osPriorityLow3', info: 'Low priority +3' }],
    [12, { name: 'osPriorityLow4', info: 'Low priority +4' }],
    [13, { name: 'osPriorityLow5', info: 'Low priority +5' }],
    [14, { name: 'osPriorityLow6', info: 'Low priority +6' }],
    [15, { name: 'osPriorityLow7', info: 'Low priority +7' }],
    [16, { name: 'osPriorityBelowNormal', info: 'Below normal priority' }],
    [17, { name: 'osPriorityBelowNormal1', info: 'Below normal +1' }],
    [18, { name: 'osPriorityBelowNormal2', info: 'Below normal +2' }],
    [19, { name: 'osPriorityBelowNormal3', info: 'Below normal +3' }],
    [20, { name: 'osPriorityBelowNormal4', info: 'Below normal +4' }],
    [21, { name: 'osPriorityBelowNormal5', info: 'Below normal +5' }],
    [22, { name: 'osPriorityBelowNormal6', info: 'Below normal +6' }],
    [23, { name: 'osPriorityBelowNormal7', info: 'Below normal +7' }],
    [24, { name: 'osPriorityNormal', info: 'Normal thread priority' }],
    [25, { name: 'osPriorityNormal1', info: 'Normal +1' }],
    [26, { name: 'osPriorityNormal2', info: 'Normal +2' }],
    [27, { name: 'osPriorityNormal3', info: 'Normal +3' }],
    [28, { name: 'osPriorityNormal4', info: 'Normal +4' }],
    [29, { name: 'osPriorityNormal5', info: 'Normal +5' }],
    [30, { name: 'osPriorityNormal6', info: 'Normal +6' }],
    [31, { name: 'osPriorityNormal7', info: 'Normal +7' }],
    [32, { name: 'osPriorityAboveNormal', info: 'Above normal priority' }],
    [33, { name: 'osPriorityAboveNormal1', info: 'Above normal +1' }],
    [34, { name: 'osPriorityAboveNormal2', info: 'Above normal +2' }],
    [35, { name: 'osPriorityAboveNormal3', info: 'Above normal +3' }],
    [36, { name: 'osPriorityAboveNormal4', info: 'Above normal +4' }],
    [37, { name: 'osPriorityAboveNormal5', info: 'Above normal +5' }],
    [38, { name: 'osPriorityAboveNormal6', info: 'Above normal +6' }],
    [39, { name: 'osPriorityAboveNormal7', info: 'Above normal +7' }],
    [40, { name: 'osPriorityHigh', info: 'High thread priority' }],
    [41, { name: 'osPriorityHigh1', info: 'High +1' }],
    [42, { name: 'osPriorityHigh2', info: 'High +2' }],
    [43, { name: 'osPriorityHigh3', info: 'High +3' }],
    [44, { name: 'osPriorityHigh4', info: 'High +4' }],
    [45, { name: 'osPriorityHigh5', info: 'High +5' }],
    [46, { name: 'osPriorityHigh6', info: 'High +6' }],
    [47, { name: 'osPriorityHigh7', info: 'High +7' }],
    [48, { name: 'osPriorityRealtime', info: 'Realtime thread priority' }],
    [49, { name: 'osPriorityRealtime1', info: 'Realtime +1' }],
    [50, { name: 'osPriorityRealtime2', info: 'Realtime +2' }],
    [51, { name: 'osPriorityRealtime3', info: 'Realtime +3' }],
    [52, { name: 'osPriorityRealtime4', info: 'Realtime +4' }],
    [53, { name: 'osPriorityRealtime5', info: 'Realtime +5' }],
    [54, { name: 'osPriorityRealtime6', info: 'Realtime +6' }],
    [55, { name: 'osPriorityRealtime7', info: 'Realtime +7' }],
    [56, { name: 'osPriorityISR', info: 'Interrupt Service Routine priority' }],
    [-1, { name: 'osPriorityError', info: 'Invalid or error priority' }],
]);

interface RTX5StackInfo extends RTOSCommon.RTOSStackInfo {
    stackOverrun: boolean;
}

// We will have two rows of headers for RTX5 and the table below describes
// the columns headers for the two rows and the width of each column as a fraction
// of the overall space.
enum DisplayFields {
    Address,
    //MemSection,
    TaskName,
    Status,
    Priority,
    StackPercent,
    StackPeak,
    StackDetails,
}

const RTOSRTX5Items: { [key: string]: RTOSCommon.DisplayColumnItem } = {};
RTOSRTX5Items[DisplayFields[DisplayFields.Address]] = {
    width: 1,
    headerRow1: 'Thread',
    headerRow2: 'Address',
};
/*RTOSRTX5Items[DisplayFields[DisplayFields.MemSection]] = {
    width: 1,
    headerRow1: '',
    headerRow2: 'Memory Section',
};*/
RTOSRTX5Items[DisplayFields[DisplayFields.TaskName]] = {
    width: 1,
    headerRow1: '',
    headerRow2: 'Name',
};
RTOSRTX5Items[DisplayFields[DisplayFields.Status]] = {
    width: 1,
    headerRow1: '',
    headerRow2: 'Status',
};
RTOSRTX5Items[DisplayFields[DisplayFields.Priority]] = {
    width: 1,
    headerRow1: '',
    headerRow2: 'Priority',
};
RTOSRTX5Items[DisplayFields[DisplayFields.StackPercent]] = {
    width: 1,
    headerRow1: 'Stack Usage',
    headerRow2: '% (Used B / Size B)',
    colType: RTOSCommon.ColTypeEnum.colTypePercentage,
};
RTOSRTX5Items[DisplayFields[DisplayFields.StackPeak]] = { 
    width: 1, 
    headerRow1: '', 
    headerRow2: '% (Peak Bytes)',
    colType: RTOSCommon.ColTypeEnum.colTypePercentage,
};
RTOSRTX5Items[DisplayFields[DisplayFields.StackDetails]] = {
    width: 1,
    headerRow1: 'Stack',
    headerRow2: 'Current SP',
    colType: RTOSCommon.ColTypeEnum.colTypeCollapse,
};

const DisplayFieldNames: string[] = Object.keys(RTOSRTX5Items);

export class RTOSRTX5 extends RTOSCommon.RTOSBase {
    // We keep a bunch of variable references (essentially pointers) that we can use to query for values
    // Since all of them are global variable, we only need to create them once per session. These are
    // similar to Watch/Hover variables
    private osRtxConfig: RTOSCommon.RTOSVarHelperMaybe;
    private osRtxInfo: RTOSCommon.RTOSVarHelperMaybe;
    private os_id: RTOSCommon.RTOSVarHelperMaybe;
    private version: RTOSCommon.RTOSVarHelperMaybe;
    private kernelState: RTOSCommon.RTOSVarHelperMaybe;
    private os_cb_sections: RTOSCommon.RTOSVarHelperMaybe;
    private os_mpi_sections: RTOSCommon.RTOSVarHelperMaybe;
    private os_mem_sections: RTOSCommon.RTOSVarHelperMaybe;
    private os_idle: RTOSCommon.RTOSVarHelperMaybe;
    private os_timer: RTOSCommon.RTOSVarHelperMaybe;
    private tzInitContextSystem_S: RTOSCommon.RTOSVarHelperMaybe;

    private stackWatermarkEnabled = false;
    private refreshQueue = Promise.resolve();

    private stale = true;
    private finalThreads: RTOSCommon.RTOSThreadInfo[] = [];
    private timeInfo = '';
    private helpHtml: string | undefined;

    constructor(public session: vscode.DebugSession) {
        super(session, 'RTX5');
    }

    public async tryDetect(useFrameId: number): Promise<RTOSCommon.RTOSBase> {
        this.progStatus = 'stopped';

        try {
            if (this.status === 'none') {
                // We only get references to all the interesting variables. Note that any one of the following can fail
                // and the caller may try again until we know that it definitely passed or failed. Note that while we
                // re-try everything, we do remember what already had succeeded and don't waste time trying again. That
                // is how this.getVarIfEmpty() works
                this.osRtxConfig = await this.getVarIfEmpty(
                    this.osRtxConfig,
                    useFrameId,
                    'osRtxConfig'
                );
                this.osRtxInfo = await this.getVarIfEmpty(
                    this.osRtxInfo,
                    useFrameId,
                    'osRtxInfo'
                );
                this.os_id = await this.getVarIfEmpty(
                    this.os_id,
                    useFrameId,
                    '(const char*)(osRtxInfo.os_id)'
                );
                this.version = await this.getVarIfEmpty(
                    this.version,
                    useFrameId,
                    '(uint32_t)(osRtxInfo.version)'
                );
                this.kernelState = await this.getVarIfEmpty(
                    this.kernelState,
                    useFrameId,
                    '(uint8_t)(osRtxInfo.kernel.state)'
                );
                this.tzInitContextSystem_S = await this.getVarIfEmpty(
                    this.tzInitContextSystem_S, useFrameId, 'TZ_InitContextSystem_S', true
                );
                this.os_cb_sections = await this.getVarIfEmpty(
                    this.os_cb_sections,
                    useFrameId,
                    'os_cb_sections',
                    true
                );
                this.os_mpi_sections = await this.getVarIfEmpty(
                    this.os_mpi_sections,
                    useFrameId,
                    'osRtxInfo.mpi'
                );
                this.os_mem_sections = await this.getVarIfEmpty(
                    this.os_mem_sections,
                    useFrameId,
                    'osRtxInfo.mem'
                );
                this.os_idle = await this.getVarIfEmpty(
                    this.os_idle,
                    useFrameId,
                    'osRtxInfo.thread.idle'
                );
                this.os_timer = await this.getVarIfEmpty(
                    this.os_timer,
                    useFrameId,
                    'osRtxInfo.timer.thread'
                );

                this.status = 'initialized';
            }
            return this;
        } catch (e) {
            if (e instanceof RTOSCommon.ShouldRetry) {
                console.error(e.message);
            } else {
                this.status = 'failed';
                this.failedWhy = e;
            }
            return this;
        }
    }

    private async readOsCbSections(frameId: number, tcbSize: number, addresses: Set<number>): Promise<void> {
        // The first two linker entries delimit the section of thread control blocks.
        const sections = await this.os_cb_sections?.getVarChildren(frameId);
        const start = parseInt(sections?.[0]?.value ?? '');
        const end = parseInt(sections?.[1]?.value ?? '');
        if (isWordAddress(start) && isWordAddress(end)) {
            for (let address = start; address + tcbSize <= end; address += tcbSize) {
                addresses.add(address);
            }
        }
    }

    private async readMpiSection(frameId: number, tcbSize: number, addresses: Set<number>): Promise<void> {
        const pools = await this.os_mpi_sections?.getVarChildren(frameId);
        const pool = fieldNumber(pools, 'thread');
        if (!isWordAddress(pool)) {
            return;
        }

        const fields = await this.getExprValChildren(`*(osRtxMpInfo_t *)${RTOSCommon.hexFormat(pool)}`, frameId);
        const base = fieldNumber(fields, 'block_base');
        const limit = fieldNumber(fields, 'block_lim');
        const stride = fieldNumber(fields, 'block_size');
        const count = fieldNumber(fields, 'max_blocks');
        if (!isWordAddress(base) || !isWordAddress(limit) || stride < tcbSize || stride % 4 !== 0 ||
            base + count * stride !== limit) {
            return;
        }
        for (let address = base; address < limit; address += stride) {
            addresses.add(address);
        }
    }

    private async readMemSection(frameId: number, tcbSize: number, addresses: Set<number>): Promise<void> {
        const pools = await this.os_mem_sections?.getVarChildren(frameId);
        const base = fieldNumber(pools, 'common');
        if (!isWordAddress(base) || base % 8 !== 0) {
            return;
        }

        // The pool starts with {size, used} and ends with an eight-byte sentinel.
        const size = parseInt(await this.getExprVal(`*(uint32_t *)${RTOSCommon.hexFormat(base)}`, frameId) ?? '');
        const headerSize = 8;
        const sentinel = base + size - headerSize;
        if (size < 3 * headerSize || size % 8 !== 0 || !isWordAddress(sentinel)) {
            return;
        }
        let block = base + headerSize;
        while (block < sentinel) {
            // Each block starts with {next, length | allocation type}, then its payload.
            const fields = await this.getExprValChildren(`*(uint32_t (*)[3])(${RTOSCommon.hexFormat(block)})`, frameId);
            const next = parseInt(fields[0]?.value ?? '');
            if (!(next > block && next <= sentinel && next % 8 === 0)) {
                break;
            }
            const info = parseInt(fields[1]?.value ?? '');
            const type = info & 3;
            const length = info - type;
            const id = parseInt(fields[2]?.value ?? '') & 0xFF;
            if (type === 1 && id === 0xF1 && length >= headerSize + tcbSize && length <= next - block) {
                addresses.add(block + headerSize);
            }
            block = next;
        }
    }

    private async gatherThreadInfo(frameId: number): Promise<RTOSCommon.RTOSThreadInfo[]> {
        const addresses = new Set<number>();
        const tcbSize = parseInt(await this.getExprVal('sizeof(osRtxThread_t)', frameId) ?? '');
        if (!(tcbSize > 0 && tcbSize % 4 === 0)) {
            throw new Error('Invalid RTX5 thread control block size');
        }
        await this.readOsCbSections(frameId, tcbSize, addresses);
        await this.readMpiSection(frameId, tcbSize, addresses);
        await this.readMemSection(frameId, tcbSize, addresses);

        const idle = parseInt(await this.os_idle?.getValue(frameId) ?? '');
        const timer = parseInt(await this.os_timer?.getValue(frameId) ?? '');
        if (isWordAddress(idle)) {
            addresses.add(idle);
        }
        if (isWordAddress(timer)) {
            addresses.add(timer);
        }

        const threads: RTOSCommon.RTOSThreadInfo[] = [];
        for (const address of Array.from(addresses).sort((a, b) => a - b)) {
            const fields = await this.getExprValChildren(`*(osRtxThread_t *)${RTOSCommon.hexFormat(address)}`, frameId);
            const fallbackName = address === idle ? '<OS Idle>' : address === timer ? '<OS Timer>' : '<not set>';
            const thread = await this.getThreadInfo(address, fields, frameId, fallbackName);
            if (thread) {
                threads.push(thread);
            }
        }
        return threads;
    }

    public async getOsRtxConfig(frameId: number): Promise<void> {
        const config = await this.osRtxConfig?.getVarChildren(frameId);
        const flags = parseInt(config?.find(v => v.name === 'flags')?.value ?? '0');
        this.stackWatermarkEnabled = (flags & (1 << 2)) !== 0;
    }

    public refresh(frameId: number): Promise<void> {
        // Stop events and manual refreshes share the same debugger variable references.
        this.refreshQueue = this.refreshQueue.then(() => this.refreshThreads(frameId));
        return this.refreshQueue;
    }

    private async refreshThreads(frameId: number): Promise<void> {
        if (this.progStatus !== 'stopped') {
            return;
        }
        this.stale = true;
        const timer = new RTOSCommon.HrTimer();
        try {
            const version = parseInt(await this.version?.getValue(frameId) ?? '');
            const state = parseInt(await this.kernelState?.getValue(frameId) ?? '');
            if (Math.floor(version / 10000000) !== 5 || !KernelState.has(state)) {
                return;
            }
            await this.getOsRtxConfig(frameId);
            const threads = await this.gatherThreadInfo(frameId);
            if (this.progStatus === 'stopped') {
                this.finalThreads = threads;
                this.timeInfo = `${new Date().toISOString()} in ${timer.deltaMs()} ms`;
                this.stale = false;
            }
        } catch (err) {
            console.error('RTX5 thread refresh failed', err);
        }
    }

    private async getThreadInfo(
        tcbAddress: number, tcbChild: DebugProtocol.Variable[], frameId: number, fallbackName: string
    ): Promise<RTOSCommon.RTOSThreadInfo | undefined> {
        if (this.progStatus !== 'stopped') {
            throw new Error('Busy');
        }
        const state = fieldNumber(tcbChild, 'state');
        const sp = fieldNumber(tcbChild, 'sp');
        if (fieldNumber(tcbChild, 'id') !== 0xF1 || !(state > 0 && sp > 0)) {
            return undefined;
        }

        const stackInfo = await this.getStackInfo(tcbChild, 0xCC, 0xE25A2EA5, frameId);
        const display: { [key: string]: RTOSCommon.DisplayRowItem } = {};
        const mySetter = (x: DisplayFields, text: string, value?: any) => {
            display[DisplayFieldNames[x]] = { text, value };
        };
        const name = tcbChild.find(field => field.name === 'name')?.value.match(/"([^"]+)"/)?.[1];
        const threadState = ThreadState.get(state);
        const priority = fieldNumber(tcbChild, 'priority');
        mySetter(DisplayFields.Address, RTOSCommon.hexFormat(tcbAddress));
        mySetter(DisplayFields.TaskName, this.htmlEscape(name ?? fallbackName));
        mySetter(DisplayFields.Status, threadState?.name ?? 'UNKNOWN');
        mySetter(DisplayFields.Priority, ThreadPriorityMap.get(priority)?.name ?? `(${priority})`);

        const { stackSize, stackUsed, stackPeak, stackOverrun } = stackInfo;
        if (stackUsed !== undefined && stackSize) {
            const percent = Math.trunc(100 * stackUsed / stackSize);
            mySetter(DisplayFields.StackPercent, `${percent} % (${stackUsed} / ${stackSize})`, percent);
        } else {
            mySetter(DisplayFields.StackPercent, 'unknown');
        }

        if (stackPeak !== undefined && stackSize) {
            const percent = Math.trunc(100 * stackPeak / stackSize);
            const alarm = stackOverrun ? ' — Stack Overrun' : '';
            mySetter(DisplayFields.StackPeak, `${percent} % (${stackPeak})${alarm}`, percent);
        } else {
            const unavailable = this.showStackPeaks ? 'unknown' : '';
            mySetter(DisplayFields.StackPeak, stackOverrun ? 'Stack Overrun' : unavailable);
        }

        const address = (value?: number) => value ? RTOSCommon.hexFormat(value) : 'unknown';
        mySetter(DisplayFields.StackDetails, address(stackInfo.stackTop), {
            Top: [address(stackInfo.stackEnd)],
            Limit: [address(stackInfo.stackStart)],
            Size: [stackSize === undefined ? 'unknown' : `${stackSize} B`],
        });

        return { display, stackInfo, running: threadState?.isRunning ?? false };
    }

    private get showStackPeaks(): boolean {
        return this.stackWatermarkEnabled && !RTOSCommon.RTOSBase.disableStackPeaks;
    }

    protected async getStackInfo(
        tcbChild: DebugProtocol.Variable[], waterMark: number, magicWord: number, frameId: number
    ): Promise<RTX5StackInfo> {
        const stackStart = fieldNumber(tcbChild, 'stack_mem');
        const stackSize = fieldNumber(tcbChild, 'stack_size');
        const stackEnd = stackStart + stackSize;
        if (!(stackStart > 0 && stackSize > 0 && stackEnd <= 0xFFFFFFFF)) {
            return { stackStart: 0, stackOverrun: false };
        }

        const info: RTX5StackInfo = { stackStart, stackEnd, stackSize, stackOverrun: false };
        let sp = fieldNumber(tcbChild, 'sp');
        let currentValid = true;
        if (fieldNumber(tcbChild, 'state') === 2) {
            const register = async (name: string) =>
                parseInt(await this.getExprVal(name, frameId).catch(() => undefined) ?? '');
            const xpsr = await register('$xpsr');
            const ipsr = xpsr & 0x1FF;
            // In a system exception the saved SP can still bound the watermark scan.
            currentValid = Number.isFinite(xpsr) && (ipsr === 0 || ipsr >= 16);
            if (currentValid) {
                const psp = await register(this.tzInitContextSystem_S ? '$psp_ns' : '$psp');
                if (psp > 0) {
                    sp = psp;
                }
            }
        }

        if (!(sp > 0 && sp <= stackEnd)) {
            return info;
        }
        const free = Math.max(0, sp - stackStart);
        const used = stackSize - free;
        info.stackOverrun = sp <= stackStart;
        if (currentValid) {
            info.stackTop = sp;
            info.stackUsed = used;
            info.stackFree = free;
        }

        if (!this.showStackPeaks) {
            return info;
        }
        // RTX5.scvd falls back to SP usage when the watermark scan is unavailable.
        info.stackPeak = used;
        if (stackSize >= 65536 || free < 4) {
            return info;
        }

        try {
            const response: DebugProtocol.ReadMemoryResponse['body'] = await this.session.customRequest('readMemory', {
                memoryReference: RTOSCommon.hexFormat(stackStart),
                count: free,
            });
            if (!response?.data || response.unreadableBytes ||
                (response.address !== undefined && parseInt(response.address) !== stackStart)) {
                return info;
            }
            const bytes = Buffer.from(response.data, 'base64').subarray(0, free);
            if (bytes.length !== free) {
                return info;
            }
            info.bytes = bytes;
            if (bytes.readUInt32LE(0) !== magicWord) {
                info.stackOverrun = true;
                info.stackPeak = stackSize;
            } else {
                // The first four bytes are reserved for the RTX5 stack guard.
                let offset = 4;
                while (offset < free && bytes[offset] === waterMark) {
                    offset++;
                }
                info.stackPeak = stackSize - (offset - 4);
            }
        } catch {
            // Some debug adapters cannot read stack memory.
        }
        return info;
    }

    public lastValidHtmlContent: RTOSCommon.HtmlInfo = { html: '', css: '' };
    public getHTML(): RTOSCommon.HtmlInfo {
        const htmlContent: RTOSCommon.HtmlInfo = { html: '', css: '' };
        let msg = '';
        if (this.status === 'none') {
            htmlContent.html = '<p>RTOS not yet fully initialized. Will occur next time program pauses</p>\n';
            return htmlContent;
        } else if (this.stale) {
            const lastHtmlInfo = this.lastValidHtmlContent;
            msg = ' Following info from last query may be stale.';
            htmlContent.html = `<p>Unable to collect full RTOS information.${msg}</p>\n` + lastHtmlInfo.html;
            htmlContent.css = lastHtmlInfo.css;
            return htmlContent;
        } else if (this.finalThreads.length === 0) {
            htmlContent.html = `<p>No ${this.name} threads detected, perhaps RTOS not yet initialized or tasks yet to be created!</p>\n`;
            return htmlContent;
        }

        const ret = this.getHTMLThreads(DisplayFieldNames, RTOSRTX5Items, this.finalThreads, this.timeInfo);
        htmlContent.html = msg + ret.html + (this.helpHtml || '');
        htmlContent.css = ret.css;

        this.lastValidHtmlContent = htmlContent;
        return this.lastValidHtmlContent;
    }
}
