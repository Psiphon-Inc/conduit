/*
 * Copyright (c) 2025, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 *
 */
import React from "react";
import { View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

import { palette } from "@/src/styles";

interface QRDisplayProps {
    data: string;
    size?: number;
    backgroundColor?: string;
    foregroundColor?: string;
}

/**
 * QR symbol tables (ISO/IEC 18004), index = version - 1, versions 1–40.
 * Error correction columns are [L, M, Q, H].
 */
const QR_MAX_VERSION = 40;

/** Total codewords (data + error correction) per version. */
const QR_TOTAL_CODEWORDS = [
    26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466, 532, 581, 655, 733,
    815, 901, 991, 1085, 1156, 1258, 1364, 1474, 1588, 1706, 1828, 1921, 2051,
    2185, 2323, 2465, 2611, 2761, 2876, 3034, 3196, 3362, 3532, 3706,
];

/** Error correction codewords per version, [L, M, Q, H]. */
const QR_EC_CODEWORDS = [
    [7, 10, 13, 17],
    [10, 16, 22, 28],
    [15, 26, 36, 44],
    [20, 36, 52, 64],
    [26, 48, 72, 88],
    [36, 64, 96, 112],
    [40, 72, 108, 130],
    [48, 88, 132, 156],
    [60, 110, 160, 192],
    [72, 130, 192, 224],
    [80, 150, 224, 264],
    [96, 176, 260, 308],
    [104, 198, 288, 352],
    [120, 216, 320, 384],
    [132, 240, 360, 432],
    [144, 280, 408, 480],
    [168, 308, 448, 532],
    [180, 338, 504, 588],
    [196, 364, 546, 650],
    [224, 416, 600, 700],
    [224, 442, 644, 750],
    [252, 476, 690, 816],
    [270, 504, 750, 900],
    [300, 560, 810, 960],
    [312, 588, 870, 1050],
    [336, 644, 952, 1110],
    [360, 700, 1020, 1200],
    [390, 728, 1050, 1260],
    [420, 784, 1140, 1350],
    [450, 812, 1200, 1440],
    [480, 868, 1290, 1530],
    [510, 924, 1350, 1620],
    [540, 980, 1440, 1710],
    [570, 1036, 1530, 1800],
    [570, 1064, 1590, 1890],
    [600, 1120, 1680, 1980],
    [630, 1204, 1770, 2100],
    [660, 1260, 1860, 2220],
    [720, 1316, 1950, 2310],
    [750, 1372, 2040, 2430],
];

/** Error correction blocks per version, [L, M, Q, H]. */
const QR_EC_BLOCKS = [
    [1, 1, 1, 1],
    [1, 1, 1, 1],
    [1, 1, 2, 2],
    [1, 2, 2, 4],
    [1, 2, 4, 4],
    [2, 4, 4, 4],
    [2, 4, 6, 5],
    [2, 4, 6, 6],
    [2, 5, 8, 8],
    [4, 5, 8, 8],
    [4, 5, 8, 11],
    [4, 8, 10, 11],
    [4, 9, 12, 16],
    [4, 9, 16, 16],
    [6, 10, 12, 18],
    [6, 10, 17, 16],
    [6, 11, 16, 19],
    [6, 13, 18, 21],
    [7, 14, 21, 25],
    [8, 16, 20, 25],
    [8, 17, 23, 25],
    [9, 17, 23, 34],
    [9, 18, 25, 30],
    [10, 20, 27, 32],
    [12, 21, 29, 35],
    [12, 23, 34, 37],
    [12, 25, 34, 40],
    [13, 26, 35, 42],
    [14, 28, 38, 45],
    [15, 29, 40, 48],
    [16, 31, 43, 51],
    [17, 33, 45, 54],
    [18, 35, 48, 57],
    [19, 37, 51, 60],
    [19, 38, 53, 63],
    [20, 40, 56, 66],
    [21, 43, 59, 70],
    [22, 45, 62, 74],
    [24, 47, 65, 77],
    [25, 49, 68, 81],
];

/** Alignment pattern centre coordinates per version. */
const QR_ALIGNMENT_POSITIONS = [
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66],
    [6, 26, 48, 70],
    [6, 26, 50, 74],
    [6, 30, 54, 78],
    [6, 30, 56, 82],
    [6, 30, 58, 86],
    [6, 34, 62, 90],
    [6, 28, 50, 72, 94],
    [6, 26, 50, 74, 98],
    [6, 30, 54, 78, 102],
    [6, 28, 54, 80, 106],
    [6, 32, 58, 84, 110],
    [6, 30, 58, 86, 114],
    [6, 34, 62, 90, 118],
    [6, 26, 50, 74, 98, 122],
    [6, 30, 54, 78, 102, 126],
    [6, 26, 52, 78, 104, 130],
    [6, 30, 56, 82, 108, 134],
    [6, 34, 60, 86, 112, 138],
    [6, 30, 58, 86, 114, 142],
    [6, 34, 62, 90, 118, 146],
    [6, 30, 54, 78, 102, 126, 150],
    [6, 24, 50, 76, 102, 128, 154],
    [6, 28, 54, 80, 106, 132, 158],
    [6, 32, 58, 84, 110, 136, 162],
    [6, 26, 54, 82, 110, 138, 166],
    [6, 30, 58, 86, 114, 142, 170],
];

/** Format-information error correction bits (L=1, M=0, Q=3, H=2) → table column. */
function ecColumn(errorCorrectLevel: number): number {
    return [1, 0, 3, 2].indexOf(errorCorrectLevel);
}

/** Character count indicator bits for byte mode at `version`. */
function byteModeLengthBits(version: number): number {
    return version < 10 ? 8 : 16;
}

/** Data codewords of `version` at `errorCorrectLevel`. */
function dataCodewords(version: number, errorCorrectLevel: number): number {
    return (
        QR_TOTAL_CODEWORDS[version - 1] -
        QR_EC_CODEWORDS[version - 1][ecColumn(errorCorrectLevel)]
    );
}

/**
 * Smallest version (1–40) holding `byteCount` bytes in one byte-mode
 * segment at `errorCorrectLevel`, or null when even version 40 is too small.
 */
function smallestVersionFor(
    byteCount: number,
    errorCorrectLevel: number,
): number | null {
    for (let version = 1; version <= QR_MAX_VERSION; version++) {
        const bits = 4 + byteModeLengthBits(version) + byteCount * 8;
        if (bits <= dataCodewords(version, errorCorrectLevel) * 8)
            return version;
    }
    return null;
}

class QRCodeGenerator {
    /**
     * Error correction level L (format bits 01, ~7% recovery), used for every
     * payload: the highest capacity, so a long claim bundle still fits, and
     * the level every existing code (pairing, single-station claims) already
     * used. Format bits: L=1, M=0, Q=3, H=2.
     */
    private static readonly ERROR_CORRECT_LEVEL = 1;
    private static readonly MODE_NUMBER = 1;
    private static readonly MODE_ALPHA_NUM = 2;
    public static readonly MODE_8BIT_BYTE = 4;

    private modules: boolean[][] = [];
    private moduleCount = 0;
    private errorCorrectLevel: number;
    private dataList: QRData[] = [];

    constructor(
        errorCorrectLevel: number = QRCodeGenerator.ERROR_CORRECT_LEVEL,
    ) {
        this.errorCorrectLevel = errorCorrectLevel;
    }

    addData(data: string) {
        const newData = new QR8bitByte(data);
        this.dataList.push(newData);
        this.typeNumber = null;
        this.codewords = null;
    }

    /** Smallest version 1–40 for the added data, or null when none holds it. */
    version(): number | null {
        try {
            return this.getTypeNumber();
        } catch {
            return null;
        }
    }

    make() {
        this.makeImpl(false, this.getBestMaskPattern());
    }

    private makeImpl(test: boolean, maskPattern: number) {
        this.moduleCount = this.getModuleCount();
        this.modules = Array(this.moduleCount)
            .fill(null)
            .map(() => Array(this.moduleCount).fill(null));

        this.setupPositionProbePattern(0, 0);
        this.setupPositionProbePattern(this.moduleCount - 7, 0);
        this.setupPositionProbePattern(0, this.moduleCount - 7);
        this.setupPositionAdjustPattern();
        this.setupTimingPattern();
        this.setupTypeInfo(test, maskPattern);

        if (this.getTypeNumber() >= 7) {
            this.setupTypeNumber(test);
        }

        // The codewords don't depend on the mask: computed once per make.
        this.codewords ??= this.createData();
        this.mapData(this.codewords, maskPattern);
    }
    private setupTypeNumber(test: boolean) {
        const bits = this.getBCHTypeNumber(this.getTypeNumber());

        for (let i = 0; i < 18; i++) {
            const mod = !test && ((bits >> i) & 1) === 1;
            this.modules[Math.floor(i / 3)][
                (i % 3) + this.moduleCount - 8 - 3
            ] = mod;
        }

        for (let i = 0; i < 18; i++) {
            const mod = !test && ((bits >> i) & 1) === 1;
            this.modules[(i % 3) + this.moduleCount - 8 - 3][
                Math.floor(i / 3)
            ] = mod;
        }
    }

    private getBCHTypeNumber(data: number): number {
        let d = data << 12;
        while (this.getBCHDigit(d) - this.getBCHDigit(0x1f25) >= 0) {
            d ^= 0x1f25 << (this.getBCHDigit(d) - this.getBCHDigit(0x1f25));
        }
        return (data << 12) | d;
    }

    public getModuleCount(): number {
        return this.getTypeNumber() * 4 + 17;
    }

    private typeNumber: number | null = null;
    private codewords: number[] | null = null;

    /** Smallest version 1–40 that holds the data; throws when none does. */
    private getTypeNumber(): number {
        if (this.typeNumber !== null) return this.typeNumber;
        const totalDataCount = this.dataList.reduce(
            (acc, data) => acc + data.getLength(),
            0,
        );
        const version = smallestVersionFor(
            totalDataCount,
            this.errorCorrectLevel,
        );
        if (version === null)
            throw new Error(
                `Data too long for QR Code: ${totalDataCount} bytes (max supported: version ${QR_MAX_VERSION})`,
            );
        this.typeNumber = version;
        return version;
    }

    private setupPositionProbePattern(row: number, col: number) {
        for (let r = -1; r <= 7; r++) {
            for (let c = -1; c <= 7; c++) {
                if (
                    row + r <= -1 ||
                    this.moduleCount <= row + r ||
                    col + c <= -1 ||
                    this.moduleCount <= col + c
                ) {
                    continue;
                }

                if (
                    (0 <= r && r <= 6 && (c === 0 || c === 6)) ||
                    (0 <= c && c <= 6 && (r === 0 || r === 6)) ||
                    (2 <= r && r <= 4 && 2 <= c && c <= 4)
                ) {
                    this.modules[row + r][col + c] = true;
                } else {
                    this.modules[row + r][col + c] = false;
                }
            }
        }
    }

    private setupTimingPattern() {
        for (let r = 8; r < this.moduleCount - 8; r++) {
            if (this.modules[r][6] === null) {
                this.modules[r][6] = r % 2 === 0;
            }
        }

        for (let c = 8; c < this.moduleCount - 8; c++) {
            if (this.modules[6][c] === null) {
                this.modules[6][c] = c % 2 === 0;
            }
        }
    }

    private setupPositionAdjustPattern() {
        const pos = this.getPatternPosition();
        for (let i = 0; i < pos.length; i++) {
            for (let j = 0; j < pos.length; j++) {
                const row = pos[i];
                const col = pos[j];

                if (this.modules[row][col] !== null) continue;

                for (let r = -2; r <= 2; r++) {
                    for (let c = -2; c <= 2; c++) {
                        if (
                            r === -2 ||
                            r === 2 ||
                            c === -2 ||
                            c === 2 ||
                            (r === 0 && c === 0)
                        ) {
                            this.modules[row + r][col + c] = true;
                        } else {
                            this.modules[row + r][col + c] = false;
                        }
                    }
                }
            }
        }
    }

    private getPatternPosition(): number[] {
        return QR_ALIGNMENT_POSITIONS[this.getTypeNumber() - 1];
    }

    private setupTypeInfo(test: boolean, maskPattern: number) {
        const data = (this.errorCorrectLevel << 3) | maskPattern;
        const bits = this.getBCHTypeInfo(data);

        for (let i = 0; i < 15; i++) {
            const mod = !test && ((bits >> i) & 1) === 1;

            if (i < 6) {
                this.modules[i][8] = mod;
            } else if (i < 8) {
                this.modules[i + 1][8] = mod;
            } else {
                this.modules[this.moduleCount - 15 + i][8] = mod;
            }
        }

        for (let i = 0; i < 15; i++) {
            const mod = !test && ((bits >> i) & 1) === 1;

            if (i < 8) {
                this.modules[8][this.moduleCount - i - 1] = mod;
            } else if (i < 9) {
                this.modules[8][15 - i - 1 + 1] = mod;
            } else {
                this.modules[8][15 - i - 1] = mod;
            }
        }

        this.modules[this.moduleCount - 8][8] = !test;
    }

    private getBCHTypeInfo(data: number): number {
        let d = data << 10;
        while (this.getBCHDigit(d) - this.getBCHDigit(0x537) >= 0) {
            d ^= 0x537 << (this.getBCHDigit(d) - this.getBCHDigit(0x537));
        }
        return ((data << 10) | d) ^ 0x5412;
    }

    private getBCHDigit(data: number): number {
        let digit = 0;
        while (data !== 0) {
            digit++;
            data >>>= 1;
        }
        return digit;
    }

    private mapData(data: number[], maskPattern: number) {
        let inc = -1;
        let row = this.moduleCount - 1;
        let bitIndex = 7;
        let byteIndex = 0;

        for (let col = this.moduleCount - 1; col > 0; col -= 2) {
            if (col === 6) col--;

            while (true) {
                for (let c = 0; c < 2; c++) {
                    if (this.modules[row][col - c] === null) {
                        let dark = false;

                        if (byteIndex < data.length) {
                            dark = ((data[byteIndex] >>> bitIndex) & 1) === 1;
                        }

                        const mask = this.getMask(maskPattern, row, col - c);

                        if (mask) {
                            dark = !dark;
                        }

                        this.modules[row][col - c] = dark;
                        bitIndex--;

                        if (bitIndex === -1) {
                            byteIndex++;
                            bitIndex = 7;
                        }
                    }
                }

                row += inc;

                if (row < 0 || this.moduleCount <= row) {
                    row -= inc;
                    inc = -inc;
                    break;
                }
            }
        }
    }

    private getMask(maskPattern: number, i: number, j: number): boolean {
        switch (maskPattern) {
            case 0:
                return (i + j) % 2 === 0;
            case 1:
                return i % 2 === 0;
            case 2:
                return j % 3 === 0;
            case 3:
                return (i + j) % 3 === 0;
            case 4:
                return (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0;
            case 5:
                return ((i * j) % 2) + ((i * j) % 3) === 0;
            case 6:
                return (((i * j) % 2) + ((i * j) % 3)) % 2 === 0;
            case 7:
                return (((i * j) % 3) + ((i + j) % 2)) % 2 === 0;
            default:
                return false;
        }
    }

    private getBestMaskPattern(): number {
        let minLostPoint = 0;
        let pattern = 0;

        for (let i = 0; i < 8; i++) {
            this.makeImpl(true, i);
            const lostPoint = this.getLostPoint();

            if (i === 0 || minLostPoint > lostPoint) {
                minLostPoint = lostPoint;
                pattern = i;
            }
        }

        return pattern;
    }

    private getLostPoint(): number {
        let lostPoint = 0;

        for (let row = 0; row < this.moduleCount; row++) {
            for (let col = 0; col < this.moduleCount; col++) {
                let sameCount = 0;
                const dark = this.modules[row][col];

                for (let r = -1; r <= 1; r++) {
                    if (row + r < 0 || this.moduleCount <= row + r) continue;

                    for (let c = -1; c <= 1; c++) {
                        if (col + c < 0 || this.moduleCount <= col + c)
                            continue;
                        if (r === 0 && c === 0) continue;

                        if (dark === this.modules[row + r][col + c]) {
                            sameCount++;
                        }
                    }
                }

                if (sameCount > 5) {
                    lostPoint += 3 + sameCount - 5;
                }
            }
        }

        return lostPoint;
    }

    private createData(): number[] {
        const buffer = new QRBitBuffer();

        for (const data of this.dataList) {
            buffer.put(data.mode, 4);
            buffer.put(data.getLength(), this.getLengthInBits(data.mode));
            data.write(buffer);
        }

        const totalDataCount = this.getTotalDataCount();
        if (buffer.getLengthInBits() > totalDataCount * 8) {
            throw new Error("Code length overflow");
        }

        if (buffer.getLengthInBits() + 4 <= totalDataCount * 8) {
            buffer.put(0, 4);
        }

        while (buffer.getLengthInBits() % 8 !== 0) {
            buffer.putBit(false);
        }

        while (true) {
            if (buffer.getLengthInBits() >= totalDataCount * 8) break;
            buffer.put(0xec, 8);

            if (buffer.getLengthInBits() >= totalDataCount * 8) break;
            buffer.put(0x11, 8);
        }

        return this.createBytes(buffer);
    }

    private createBytes(buffer: QRBitBuffer): number[] {
        let offset = 0;
        let maxDcCount = 0;
        let maxEcCount = 0;

        const dcdata: number[][] = [];
        const ecdata: number[][] = [];

        const rsBlocks = this.getRSBlocks();

        for (let r = 0; r < rsBlocks.length; r++) {
            const dcCount = rsBlocks[r].dataCount;
            const ecCount = rsBlocks[r].totalCount - dcCount;

            maxDcCount = Math.max(maxDcCount, dcCount);
            maxEcCount = Math.max(maxEcCount, ecCount);

            dcdata[r] = Array(dcCount);

            for (let i = 0; i < dcdata[r].length; i++) {
                dcdata[r][i] = 0xff & buffer.buffer[i + offset];
            }
            offset += dcCount;

            const rsPoly = this.getErrorCorrectPolynomial(ecCount);
            const rawPoly = new QRPolynomial(dcdata[r], rsPoly.getLength() - 1);

            const modPoly = rawPoly.mod(rsPoly);
            ecdata[r] = Array(rsPoly.getLength() - 1);
            for (let i = 0; i < ecdata[r].length; i++) {
                const modIndex = i + modPoly.getLength() - ecdata[r].length;
                ecdata[r][i] = modIndex >= 0 ? modPoly.get(modIndex) : 0;
            }
        }

        let totalCodeCount = 0;
        for (let i = 0; i < rsBlocks.length; i++) {
            totalCodeCount += rsBlocks[i].totalCount;
        }

        const data = Array(totalCodeCount);
        let index = 0;

        for (let i = 0; i < maxDcCount; i++) {
            for (let r = 0; r < rsBlocks.length; r++) {
                if (i < dcdata[r].length) {
                    data[index++] = dcdata[r][i];
                }
            }
        }

        for (let i = 0; i < maxEcCount; i++) {
            for (let r = 0; r < rsBlocks.length; r++) {
                if (i < ecdata[r].length) {
                    data[index++] = ecdata[r][i];
                }
            }
        }

        return data;
    }

    /**
     * Reed-Solomon blocks of the version and level: the codewords are split
     * into `blocks` blocks with an equal number of error correction codewords;
     * when they don't divide evenly, the last blocks hold one more data
     * codeword.
     */
    private getRSBlocks(): RSBlock[] {
        const version = this.getTypeNumber();
        const column = ecColumn(this.errorCorrectLevel);
        const total = QR_TOTAL_CODEWORDS[version - 1];
        const blocks = QR_EC_BLOCKS[version - 1][column];
        const ecPerBlock = QR_EC_CODEWORDS[version - 1][column] / blocks;
        const longBlocks = total % blocks;
        const shortTotal = Math.floor(total / blocks);
        const list: RSBlock[] = [];
        for (let i = 0; i < blocks; i++) {
            const blockTotal =
                i < blocks - longBlocks ? shortTotal : shortTotal + 1;
            list.push(new RSBlock(blockTotal, blockTotal - ecPerBlock));
        }
        return list;
    }

    private getTotalDataCount(): number {
        let totalDataCount = 0;
        const rsBlocks = this.getRSBlocks();

        for (let i = 0; i < rsBlocks.length; i++) {
            totalDataCount += rsBlocks[i].dataCount;
        }

        return totalDataCount;
    }

    private getLengthInBits(mode: number): number {
        const typeNumber = this.getTypeNumber();

        if (1 <= typeNumber && typeNumber < 10) {
            switch (mode) {
                case QRCodeGenerator.MODE_NUMBER:
                    return 10;
                case QRCodeGenerator.MODE_ALPHA_NUM:
                    return 9;
                case QRCodeGenerator.MODE_8BIT_BYTE:
                    return 8;
                default:
                    return 8;
            }
        } else if (typeNumber < 27) {
            switch (mode) {
                case QRCodeGenerator.MODE_NUMBER:
                    return 12;
                case QRCodeGenerator.MODE_ALPHA_NUM:
                    return 11;
                case QRCodeGenerator.MODE_8BIT_BYTE:
                    return 16;
                default:
                    return 16;
            }
        } else {
            switch (mode) {
                case QRCodeGenerator.MODE_NUMBER:
                    return 14;
                case QRCodeGenerator.MODE_ALPHA_NUM:
                    return 13;
                case QRCodeGenerator.MODE_8BIT_BYTE:
                    return 16;
                default:
                    return 16;
            }
        }
    }

    private getErrorCorrectPolynomial(
        errorCorrectLength: number,
    ): QRPolynomial {
        let a = new QRPolynomial([1], 0);

        for (let i = 0; i < errorCorrectLength; i++) {
            a = a.multiply(new QRPolynomial([1, this.gexp(i)], 0));
        }

        return a;
    }

    public glog(n: number): number {
        if (n < 1) throw new Error("glog(" + n + ")");

        return QRCodeGenerator.LOG_TABLE[n];
    }

    public gexp(n: number): number {
        while (n < 0) {
            n += 255;
        }

        while (n >= 256) {
            n -= 255;
        }

        return QRCodeGenerator.EXP_TABLE[n];
    }

    private static readonly EXP_TABLE = Array(256);
    private static readonly LOG_TABLE = Array(256);

    public static initializeTables() {
        for (let i = 0; i < 8; i++) {
            QRCodeGenerator.EXP_TABLE[i] = 1 << i;
        }
        for (let i = 8; i < 256; i++) {
            QRCodeGenerator.EXP_TABLE[i] =
                QRCodeGenerator.EXP_TABLE[i - 4] ^
                QRCodeGenerator.EXP_TABLE[i - 5] ^
                QRCodeGenerator.EXP_TABLE[i - 6] ^
                QRCodeGenerator.EXP_TABLE[i - 8];
        }
        for (let i = 0; i < 255; i++) {
            QRCodeGenerator.LOG_TABLE[QRCodeGenerator.EXP_TABLE[i]] = i;
        }
    }

    isDark(row: number, col: number): boolean {
        if (
            row < 0 ||
            this.moduleCount <= row ||
            col < 0 ||
            this.moduleCount <= col
        ) {
            throw new Error(row + "," + col);
        }
        return this.modules[row][col];
    }
}

class QRBitBuffer {
    buffer: number[] = [];
    length = 0;

    get(index: number): boolean {
        const bufIndex = Math.floor(index / 8);
        return ((this.buffer[bufIndex] >>> (7 - (index % 8))) & 1) === 1;
    }

    put(num: number, length: number) {
        for (let i = 0; i < length; i++) {
            this.putBit(((num >>> (length - i - 1)) & 1) === 1);
        }
    }

    getLengthInBits(): number {
        return this.length;
    }

    putBit(bit: boolean) {
        const bufIndex = Math.floor(this.length / 8);
        if (this.buffer.length <= bufIndex) {
            this.buffer.push(0);
        }

        if (bit) {
            this.buffer[bufIndex] |= 0x80 >>> this.length % 8;
        }

        this.length++;
    }
}

abstract class QRData {
    mode: number;
    data: string;

    constructor(mode: number, data: string) {
        this.mode = mode;
        this.data = data;
    }

    abstract getLength(): number;
    abstract write(buffer: QRBitBuffer): void;
}

/** Byte mode segment: the UTF-8 bytes of the text (ASCII links unchanged). */
class QR8bitByte extends QRData {
    private bytes: Uint8Array;

    constructor(data: string) {
        super(QRCodeGenerator.MODE_8BIT_BYTE, data);
        this.bytes = new TextEncoder().encode(data);
    }

    getLength(): number {
        return this.bytes.length;
    }

    write(buffer: QRBitBuffer) {
        for (const byte of this.bytes) {
            buffer.put(byte, 8);
        }
    }
}

class QRPolynomial {
    num: number[];

    constructor(num: number[], shift: number) {
        if (num.length === 0) {
            throw new Error(num.length + "/" + shift);
        }

        let offset = 0;

        while (offset < num.length && num[offset] === 0) {
            offset++;
        }

        this.num = Array(num.length - offset + shift);
        for (let i = 0; i < num.length - offset; i++) {
            this.num[i] = num[i + offset];
        }
    }

    get(index: number): number {
        return this.num[index];
    }

    getLength(): number {
        return this.num.length;
    }

    multiply(e: QRPolynomial): QRPolynomial {
        const num = Array(this.getLength() + e.getLength() - 1);

        for (let i = 0; i < this.getLength(); i++) {
            for (let j = 0; j < e.getLength(); j++) {
                num[i + j] ^= QRCodeGenerator.prototype.gexp(
                    QRCodeGenerator.prototype.glog(this.get(i)) +
                        QRCodeGenerator.prototype.glog(e.get(j)),
                );
            }
        }

        return new QRPolynomial(num, 0);
    }

    mod(e: QRPolynomial): QRPolynomial {
        if (this.getLength() - e.getLength() < 0) {
            return this;
        }

        const ratio =
            QRCodeGenerator.prototype.glog(this.get(0)) -
            QRCodeGenerator.prototype.glog(e.get(0));

        const num = Array(this.getLength());

        for (let i = 0; i < this.getLength(); i++) {
            num[i] = this.get(i);
        }

        for (let i = 0; i < e.getLength(); i++) {
            num[i] ^= QRCodeGenerator.prototype.gexp(
                QRCodeGenerator.prototype.glog(e.get(i)) + ratio,
            );
        }

        return new QRPolynomial(num, 0).mod(e);
    }
}

class RSBlock {
    totalCount: number;
    dataCount: number;

    constructor(totalCount: number, dataCount: number) {
        this.totalCount = totalCount;
        this.dataCount = dataCount;
    }
}

QRCodeGenerator.initializeTables();

/**
 * Smallest module edge (px/dp) a dense QR code is drawn with. A heuristic,
 * not measured: no scan tests back it (it assumes a phone camera reads
 * ~2 CSS px modules from a screen at a normal distance; real limits depend
 * on display density, camera and scanner). Callers whose code can be dense
 * (claim bundles) size it with `qrModuleCount` and show a fallback instead
 * of a smaller code. Revisit with device scan evidence.
 */
export const QR_MIN_MODULE_PX = 2;

/**
 * Modules per side of `data`'s code (version × 4 + 17, byte mode, level L,
 * smallest of versions 1–40), or null when `data` is empty or longer than
 * version 40 holds (2953 bytes).
 */
export function qrModuleCount(data: string): number | null {
    if (data.length === 0) return null;
    const generator = new QRCodeGenerator();
    generator.addData(data);
    const version = generator.version();
    return version === null ? null : version * 4 + 17;
}

/**
 * Whether `QRDisplay` renders `data` (true exactly when it would not
 * throw): non-empty and at most 2953 bytes (version 40, level L). Callers
 * with variable-length content check first instead of rendering a
 * component that would throw; legibility at a given size is the caller's
 * check (`qrModuleCount`, `QR_MIN_MODULE_PX`).
 */
export function canEncodeQRData(data: string): boolean {
    return qrModuleCount(data) !== null;
}

/**
 * The dark modules of `data`'s code as one SVG path in module units (the
 * code is `moduleCount` units square): each horizontal run of dark modules
 * in a row is one `M{x} {y}h{run}v1h-{run}z` rectangle. One path instead of
 * one element per module keeps a dense code (claim bundle, up to 177 × 177
 * modules) at three SVG nodes.
 */
function qrModulesPath(data: string): {
    readonly moduleCount: number;
    readonly path: string;
} {
    const generator = new QRCodeGenerator();
    generator.addData(data);
    generator.make();
    const moduleCount = generator.getModuleCount();
    const runs: string[] = [];
    for (let row = 0; row < moduleCount; row++) {
        let col = 0;
        while (col < moduleCount) {
            if (!generator.isDark(row, col)) {
                col++;
                continue;
            }
            const start = col;
            while (col < moduleCount && generator.isDark(row, col)) col++;
            const run = col - start;
            runs.push(`M${start} ${row}h${run}v1h-${run}z`);
        }
    }
    return { moduleCount, path: runs.join("") };
}

/**
 * The code for `data`, `size` px square: background plus one path of
 * square dark modules (no quiet zone; callers add one). Static: the former
 * Skia version pulsed rounded module corners from a requestAnimationFrame
 * loop; scannability is the requirement, so modules are plain squares.
 */
export const QRDisplay: React.FC<QRDisplayProps> = ({
    data,
    size = 200,
    backgroundColor = palette.white,
    foregroundColor = palette.black,
}) => {
    const { moduleCount, path } = React.useMemo(
        () => qrModulesPath(data),
        [data],
    );

    return (
        <View style={{ width: size, height: size }}>
            <Svg
                width={size}
                height={size}
                viewBox={`0 0 ${moduleCount} ${moduleCount}`}
            >
                <Rect
                    x={0}
                    y={0}
                    width={moduleCount}
                    height={moduleCount}
                    fill={backgroundColor}
                />
                <Path d={path} fill={foregroundColor} />
            </Svg>
        </View>
    );
};
