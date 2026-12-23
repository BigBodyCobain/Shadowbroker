import { describe, expect, it } from 'vitest';
import { resolveAcTypeWiki } from '@/lib/aircraftTypeWiki';

describe('resolveAcTypeWiki', () => {
    it.each([
        ['E3CF', 'Boeing E-3 Sentry'],
        ['E-3B', 'Boeing E-3 Sentry'],
        ['Boeing E-3G Sentry', 'Boeing E-3 Sentry'],
        ['KC-135R', 'Boeing KC-135 Stratotanker'],
        ['F-16AM', 'General Dynamics F-16 Fighting Falcon'],
        ['C-5M', 'Lockheed C-5 Galaxy'],
        ['Su-30SM', 'Sukhoi Su-30'],
        ['Hawk T1', 'BAE Systems Hawk'],
        ['Hawk T2', 'BAE Systems Hawk'],
        ['Tu-22M3', 'Tupolev Tu-22M'],
        ['Tu-22M', 'Tupolev Tu-22M'],
    ])('maps %s to %s', (type, title) => {
        expect(resolveAcTypeWiki(type)).toBe(title);
    });

    it.each(['E35L', 'BE35', 'E390', 'C510', 'C172', 'A109', 'P180', 'F100', 'J100'])(
        'does not map civil type %s to a military aircraft',
        (type) => {
            expect(resolveAcTypeWiki(type)).toBeNull();
        },
    );
});
