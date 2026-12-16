import {afterEach,expect,it,vi} from 'vitest';
import {today} from '../server/db';
import {cents,dateNow,displayDate,displayReminderTime,money} from '../src/api';

afterEach(()=>{vi.useRealTimers();});

it('converte BRL em centavos e preserva centavos e sinal na exibição',()=>{
  expect(cents('R$ 1.234,56')).toBe(123456);
  expect(money(123456).replace(/\s/g,' ')).toBe('R$ 1.234,56');
  expect(cents(money(-1))).toBe(-1);
  expect(()=>cents('12,345')).toThrow();
});

it('vira o ano à meia-noite de Cuiabá no servidor e na interface',()=>{
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-01-01T03:59:59Z'));
  expect(today()).toBe('2025-12-31');
  expect(dateNow()).toBe(today());
  expect(displayReminderTime(Date.now())).toContain('23:59');
  vi.advanceTimersByTime(1000);
  expect(today()).toBe('2026-01-01');
  expect(displayDate(dateNow())).toBe('01/01/2026');
  expect(displayReminderTime(Date.now())).toContain('00:00');
});
