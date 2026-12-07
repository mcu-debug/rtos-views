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

type ReadThread = (address: number) => Promise<DebugProtocol.Variable[]>;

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

type RTX5StackInfo = RTOSCommon.RTOSStackInfo & { stackOverrun?: boolean; usingSavedSP?: boolean };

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

    private os_Config = {
        stack_check:  false,
        stack_wmark:  false,
        safety_feat:  false,
        safety_class: false,
        exec_zone:    false,
        watchdog:     false,
        obj_check:    false,
        svc_check:    false,
    };

    private stale = true;
    private foundThreads: RTOSCommon.RTOSThreadInfo[] = [];
    private finalThreads: RTOSCommon.RTOSThreadInfo[] = [];
    private timeInfo = '';
    private helpHtml: string | undefined;

    constructor(public session: vscode.DebugSession) {
        super(session, 'RTX5');
    }

    public async tryDetect(useFrameId: number): Promise<RTOSCommon.RTOSBase> {
        this.progStatus = 'stopped';

        // Detection of symbols that must not exist
        try {
            if(this.status === 'none') {
                this.tzInitContextSystem_S = await this.getVarIfEmpty(
                    this.tzInitContextSystem_S,
                    useFrameId,
                    'TZ_InitContextSystem_S'
                );
            }
            console.log('RTX5: Trustzone detected');
        } catch (e) {
            console.log('RTX5: No Trustzone detected');
        }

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
                this.os_cb_sections = await this.getVarIfEmpty(
                    this.os_cb_sections,
                    useFrameId,
                    'os_cb_sections', true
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

    private async readOsCbSections(frameId: number, tcbSize: number, readThread: ReadThread): Promise<void> {
        // The first two linker entries delimit the section of thread control blocks.
        const sections = await this.os_cb_sections?.getVarChildren(frameId);
        const start = parseInt(sections?.[0]?.value ?? '');
        const end = parseInt(sections?.[1]?.value ?? '');
        if (isWordAddress(start) && isWordAddress(end)) {
            for (let address = start; address + tcbSize <= end; address += tcbSize) {
                await readThread(address);
            }
        }
    }

    private async readMpiSection(frameId: number, tcbSize: number, readThread: ReadThread): Promise<void> {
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
            await readThread(address);
        }
    }

    private async readMemSection(frameId: number, tcbSize: number, readThread: ReadThread): Promise<void> {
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
                await readThread(block + headerSize);
            }
            block = next;
        }
    }

    private async readSchedulerThreads(frameId: number, readThread: ReadThread): Promise<void> {
        // Application-supplied TCBs can live outside the RTX pools and linker section.
        const lists = [
            { head: 'run.curr' },
            { head: 'ready.thread_list', next: 'thread_next' },
            { head: 'delay_list', next: 'delay_next' },
            { head: 'wait_list', next: 'delay_next' },
        ];
        for (const { head, next } of lists) {
            const pointer = await this.getExprVal(`osRtxInfo.thread.${head}`, frameId).catch(() => undefined);
            let address = parseInt(pointer ?? '');
            const visited = new Set<number>();
            // Match RTX5.scvd's traversal limit and stop early on cyclic lists.
            while (isWordAddress(address) && visited.size < 1024 && !visited.has(address)) {
                visited.add(address);
                const fields = await readThread(address).catch(() => undefined);
                if (!next || fieldNumber(fields, 'id') !== 0xF1) {
                    break;
                }
                address = fieldNumber(fields, next);
            }
        }
    }

    private async gatherThreadInfo(frameId: number): Promise<void> {
        const threads = new Map<number, DebugProtocol.Variable[]>();
        const readThread = async (address: number) => {
            let fields = threads.get(address);
            if (!fields) {
                fields = await this.getExprValChildren(`*(osRtxThread_t *)${RTOSCommon.hexFormat(address)}`, frameId);
                threads.set(address, fields);
            }
            return fields;
        };
        const size = await this.getExprVal('sizeof(osRtxThread_t)', frameId).catch(() => undefined);
        const tcbSize = parseInt(size ?? '');
        if (tcbSize > 0 && tcbSize % 4 === 0) {
            await this.readOsCbSections(frameId, tcbSize, readThread);
            await this.readMpiSection(frameId, tcbSize, readThread);
            await this.readMemSection(frameId, tcbSize, readThread);
        }
        for (const pointer of [this.os_idle, this.os_timer]) {
            const address = parseInt(await pointer?.getValue(frameId) ?? '');
            if (isWordAddress(address)) {
                await readThread(address);
            }
        }

        await this.readSchedulerThreads(frameId, readThread);
        await Promise.all(Array.from(threads, ([address, fields]) => this.getThreadInfo(fields, frameId, address)));
    }

    public async getOsRtxConfig(frameId: number): Promise<void> {
        if (this.osRtxConfig) {
            const osRtxConfig = await this.osRtxConfig?.getVarChildren(frameId);
            const osRtxConfigObject = osRtxConfig?.find(v => v.name === 'flags');
            const os_ConfigFlags = parseInt(osRtxConfigObject?.value ?? '0');
            this.os_Config = {
                stack_check:  (os_ConfigFlags >> 1) & 1 ? true : false,
                stack_wmark:  (os_ConfigFlags >> 2) & 1 ? true : false,
                safety_feat:  (os_ConfigFlags >> 3) & 1 ? true : false,
                safety_class: (os_ConfigFlags >> 4) & 1 ? true : false,
                exec_zone:    (os_ConfigFlags >> 5) & 1 ? true : false,
                watchdog:     (os_ConfigFlags >> 6) & 1 ? true : false,
                obj_check:    (os_ConfigFlags >> 7) & 1 ? true : false,
                svc_check:    (os_ConfigFlags >> 8) & 1 ? true : false,
            };
            //console.log('RTX5: os_Config flags:', this.os_Config);
        }
    }

    private refreshQueue = Promise.resolve();

    public refresh(frameId: number): Promise<void> {
        this.refreshQueue = this.refreshQueue.then(() => this.refreshThreads(frameId));
        return this.refreshQueue;
    }

    private refreshThreads(frameId: number): Promise<void> {
        return new Promise<void>((resolve) => {
            if (this.progStatus !== 'stopped' || !this.os_id) {
                resolve();
                return;
            }

            const timer = new RTOSCommon.HrTimer();
            this.stale = true;
            this.timeInfo = new Date().toISOString();
            this.foundThreads = [];

            this.os_id.getValue(frameId).then(
                async (str) => {
                    await this.getOsRtxConfig(frameId);

                    const os_id = str?.split(' "')[1]?.replace(/"$/, '') ?? '<OS not detected>';
                    const osVersionStr = await this.version?.getValue(frameId);
                    const osVersion = osVersionStr ? parseInt(osVersionStr) : 0;
                    const osKernelStateStr = await this.kernelState?.getValue(frameId);
                    const osKernelState = parseInt(osKernelStateStr ?? '');
                    const osKernelStateText = KernelState.get(osKernelState) ?? { name: 'UNKNOWN', info: 'Unknown state' };
                    console.log(`RTX5: os_id = ${os_id}, version = ${osVersion}, kernelState = ${osKernelStateText.name}`);

                    if (this.progStatus !== 'stopped' || Math.floor(osVersion / 10000000) !== 5 || !KernelState.has(osKernelState)) {
                        return;
                    }
                    if (osKernelState === 0 || osKernelState === 5) {
                        this.finalThreads = [];
                        this.stale = false;
                        return;
                    }
                    await this.gatherThreadInfo(frameId);
                    if (this.progStatus === 'stopped') {
                        this.finalThreads = this.foundThreads.sort((a, b) =>
                            parseInt(a.display['Address'].text) - parseInt(b.display['Address'].text)
                        );
                        this.stale = false;
                        this.timeInfo += ' in ' + timer.deltaMs() + ' ms';
                    }
                }
            ).catch(err => console.error(err)).finally(resolve);
        });
    }

    private getTimerOrIdle(address: number) {
        if (address === parseInt(this.os_timer?.value ?? '')) {
            return '&lt;OS Timer&gt;';
        }
        if (address === parseInt(this.os_idle?.value ?? '')) {
            return '&lt;OS Idle&gt;';
        }
        return undefined;
    }


    private async getThreadInfo(tcbChild: DebugProtocol.Variable[], frameId: number, tcbAddress: number): Promise<void> {
        const stateValue = fieldNumber(tcbChild, 'state');
        if (!(fieldNumber(tcbChild, 'id') === 0xF1 && stateValue > 0 && fieldNumber(tcbChild, 'sp') > 0)) {
            return;
        }
        if (this.progStatus !== 'stopped') {
            throw new Error('Busy');
        }
        const stackWatermark = 0xCC;
        const stackMagicWord = 0xE25A2EA5;
        const foundThreads = this.foundThreads; // Keep pending reads with the refresh that started them.
        const stackInfo = await this.getStackInfo(tcbChild, stackWatermark, stackMagicWord, frameId);
        const display: { [key: string]: RTOSCommon.DisplayRowItem } = {};
        const mySetter = (x: DisplayFields, text: string, value?: any) => {
            display[DisplayFieldNames[x]] = { text, value };
        };

        return new Promise<void>((resolve, reject) => {
            if (this.progStatus !== 'stopped') {
                reject(new Error('Busy'));
                return;
            }

            mySetter(DisplayFields.Address, RTOSCommon.hexFormat(tcbAddress));
            const name = tcbChild.find(item => item.name === 'name')?.value.match(/"([^"]+)"/)?.[1];
            const state = ThreadState.get(stateValue);
            const priority = fieldNumber(tcbChild, 'priority');
            mySetter(DisplayFields.TaskName, name ? this.htmlEscape(name) : this.getTimerOrIdle(tcbAddress) ?? '&lt;not set&gt;');
            mySetter(DisplayFields.Status, state?.name ?? 'UNKNOWN');
            mySetter(DisplayFields.Priority, ThreadPriorityMap.get(priority)?.name ?? (Number.isFinite(priority) ? `(${priority})` : 'unknown'));

            // Stack usage
            if(stackInfo.stackUsed !== undefined && stackInfo.stackSize) {
                const stackPercent = Math.trunc(100 * stackInfo.stackUsed / stackInfo.stackSize);
                mySetter(
                    DisplayFields.StackPercent,
                    `${stackPercent} % (${stackInfo.stackUsed} / ${stackInfo.stackSize})`,
                    stackPercent
                );
            } else {
                mySetter(DisplayFields.StackPercent, 'unknown');
            }

            // Stack peak
            if (stackInfo.stackPeak !== undefined && stackInfo.stackSize) {
                const peakPercent = Math.trunc(100 * stackInfo.stackPeak / stackInfo.stackSize);
                const alarm = stackInfo.stackOverrun ? ' — Stack Overrun' : '';
                mySetter(DisplayFields.StackPeak, `${peakPercent} % (${stackInfo.stackPeak})${alarm}`, peakPercent);
            } else {
                const unavailable = this.showStackPeaks ? 'unknown' : '';
                mySetter(DisplayFields.StackPeak, stackInfo.stackOverrun ? 'Stack Overrun' : unavailable);
            }

            const address = (value?: number) => value ? RTOSCommon.hexFormat(value) : 'unknown';
            const spText = address(stackInfo.stackTop) + (stackInfo.usingSavedSP ? ' (saved)' : '');
            mySetter(DisplayFields.StackDetails, spText, {
                Top: [address(stackInfo.stackEnd)],
                Limit: [address(stackInfo.stackStart)],
                Size: [stackInfo.stackSize === undefined ? 'unknown' : `${stackInfo.stackSize} B`],
            });

            const thread: RTOSCommon.RTOSThreadInfo = {
                display: display,
                stackInfo: stackInfo,
                running: state?.isRunning ?? false,
            };
            foundThreads.push(thread);
            resolve();
        });
    }

    private get showStackPeaks(): boolean {
        return this.os_Config.stack_wmark && !RTOSCommon.RTOSBase.disableStackPeaks;
    }

    protected async getStackInfo(tcbChild: DebugProtocol.Variable[], waterMark: number, magicWord: number, frameId: number): Promise<RTX5StackInfo> {
        const stackSize = fieldNumber(tcbChild, 'stack_size');
        const stackMemAddr = fieldNumber(tcbChild, 'stack_mem');
        const stackEnd = stackMemAddr + stackSize;
        if (!(stackMemAddr > 0 && stackSize > 0 && stackEnd <= 0xFFFFFFFF)) {
            return { stackStart: 0 };
        }
        const threadRunning = fieldNumber(tcbChild, 'state') === 2;
        let currStackPointer = fieldNumber(tcbChild, 'sp');
        let spSource: 'saved' | 'live' | 'unavailable' = 'saved';

        if (threadRunning) {
            const pspName = this.tzInitContextSystem_S ? 'psp_ns' : 'psp';
            const registers = await this.readUint32Registers(frameId, ['xpsr', pspName]);
            const xpsr = registers.get('xpsr');
            // Some GDB adapters expose only flag text. The masked expression returns an integer.
            const ipsr = xpsr === undefined ? await this.evaluateUint32(frameId, '($xpsr & 0x1ff)') : xpsr & 0x1ff;
            if (ipsr === 0 || (ipsr !== undefined && ipsr >= 16)) {
                const psp = registers.get(pspName) ?? await this.evaluateUint32(frameId, `$${pspName}`);
                if (psp !== undefined && psp > 0 && psp <= stackEnd) {
                    currStackPointer = psp;
                    spSource = 'live';
                }
            } else if (ipsr !== undefined) {
                spSource = 'unavailable'; // System exception. Keep the saved SP for the peak calculation only.
            }
        }

        if (!(currStackPointer > 0 && currStackPointer <= stackEnd)) {
            return { stackStart: stackMemAddr, stackEnd, stackSize };
        }

        const free = Math.max(0, currStackPointer - stackMemAddr);
        const stackCurrentUsed = stackEnd - currStackPointer;
        let stackBytes: Uint8Array | undefined;
        let stackOverrun = currStackPointer <= stackMemAddr;
        // RTX5.scvd uses current usage when the watermark scan is unavailable.
        let stackPeak = this.showStackPeaks ? stackCurrentUsed : undefined;
        if (this.showStackPeaks && stackSize < 65536 && free >= 4) {
            const memArg: DebugProtocol.ReadMemoryArguments = {
                memoryReference: RTOSCommon.hexFormat(stackMemAddr),
                count: free,
            };
            try {
                const stackData = await this.session.customRequest('readMemory', memArg);
                const bytes = Buffer.from(stackData?.data ?? '', 'base64');
                if (bytes.length >= free && !stackData.unreadableBytes &&
                    (stackData.address === undefined || parseInt(stackData.address) === stackMemAddr)) {
                    stackBytes = bytes.subarray(0, free);
                    if (bytes.readUInt32LE(0) !== magicWord) {
                        stackOverrun = true;
                        stackPeak = stackSize;
                    } else {
                        const unused = stackBytes.subarray(4).findIndex(b => b !== waterMark);
                        stackPeak = stackSize - (unused >= 0 ? unused : free - 4);
                    }
                }
            } catch (e) {
                console.log(e);
            }
        }

        const currentValid = spSource !== 'unavailable';
        return {
            stackStart: stackMemAddr, // address of stack buffer, lower address
            stackTop: currentValid ? currStackPointer : undefined, // current SP of thread
            usingSavedSP: threadRunning && spSource === 'saved',
            stackEnd: stackEnd, // highest address, start+size
            stackSize: stackSize, // size of stack buffer
            stackUsed: currentValid ? stackCurrentUsed : undefined, // current used stack size
            stackFree: currentValid ? free : undefined, // current free stack size
            stackPeak: stackPeak, // peak stack usage
            stackOverrun,
            bytes: stackBytes
        };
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
            this.lastValidHtmlContent = htmlContent;
            return htmlContent;
        }

        const ret = this.getHTMLThreads(DisplayFieldNames, RTOSRTX5Items, this.finalThreads, this.timeInfo);
        htmlContent.html = msg + ret.html + (this.helpHtml || '');
        htmlContent.css = ret.css;

        this.lastValidHtmlContent = htmlContent;
        return this.lastValidHtmlContent;
    }
}
