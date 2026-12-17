import {
  DayType,
  SchoolCalendarDay,
  SchoolSettings,
  SessionType,
  normalizeSession,
} from '../types';
import { STORAGE_KEYS, safeLocalStorageSet } from './storageService';
import { DEFAULT_SETTINGS } from '../config/constants';

const INITIAL_CALENDAR_DAYS: SchoolCalendarDay[] = [
  {
    date: '2026-09-02',
    dayType: 'HOLIDAY',
    title: 'Nghỉ Quốc khánh 2/9',
    isAttendanceRequired: false,
    morningRequired: false,
    afternoonRequired: false,
    note: 'Nghỉ lễ theo quy định nhà nước',
  },
  {
    date: '2026-09-05',
    dayType: 'SPECIAL_SCHOOL_DAY',
    title: 'Khai giảng năm học mới',
    isAttendanceRequired: true,
    morningRequired: true,
    afternoonRequired: false,
    note: 'Điểm danh buổi sáng toàn trường dịp khai giảng',
  },
  {
    date: '2026-11-20',
    dayType: 'SPECIAL_SCHOOL_DAY',
    title: 'Kỷ niệm Ngày Nhà giáo Việt Nam',
    isAttendanceRequired: true,
    morningRequired: true,
    afternoonRequired: false,
    note: 'Lễ mít tinh và sinh hoạt truyền thống buổi sáng',
  },
  {
    date: '2027-01-01',
    dayType: 'HOLIDAY',
    title: 'Tết Dương lịch',
    isAttendanceRequired: false,
    morningRequired: false,
    afternoonRequired: false,
    note: 'Nghỉ Tết Dương lịch',
  },
];

export const DAY_OF_WEEK_LABELS: Record<number, string> = {
  0: 'Chủ nhật',
  1: 'Thứ Hai',
  2: 'Thứ Ba',
  3: 'Thứ Tư',
  4: 'Thứ Năm',
  5: 'Thứ Sáu',
  6: 'Thứ Bảy',
};

export interface SessionRequirementResult {
  required: boolean;
  reason: string;
  dayType: DayType;
  title?: string;
  dayOfWeek: number;
  dayOfWeekLabel: string;
}

class SchoolCalendarService {
  private getStorageKey(): string {
    return (STORAGE_KEYS as any).SCHOOL_CALENDAR || 'thcs_banbo_v2_school_calendar';
  }

  public getDayOfWeek(dateStr: string): number {
    try {
      const [year, month, day] = dateStr.split('-').map(Number);
      const d = new Date(year, month - 1, day);
      return d.getDay();
    } catch {
      return 1;
    }
  }

  public getDayOfWeekLabel(dayOfWeek: number): string {
    return DAY_OF_WEEK_LABELS[dayOfWeek] || 'Ngày học';
  }

  public getCalendarDays(): SchoolCalendarDay[] {
    try {
      const raw = localStorage.getItem(this.getStorageKey());
      if (raw) {
        return JSON.parse(raw);
      }
      safeLocalStorageSet(this.getStorageKey(), JSON.stringify(INITIAL_CALENDAR_DAYS));
      return INITIAL_CALENDAR_DAYS;
    } catch {
      return INITIAL_CALENDAR_DAYS;
    }
  }

  public getCalendarDay(date: string): SchoolCalendarDay | null {
    const list = this.getCalendarDays();
    return list.find(d => d.date === date) || null;
  }

  public saveCalendarDay(day: SchoolCalendarDay): boolean {
    try {
      const list = this.getCalendarDays();
      const idx = list.findIndex(d => d.date === day.date);
      if (idx >= 0) {
        list[idx] = { ...list[idx], ...day, updatedAt: new Date().toISOString() };
      } else {
        list.push({ ...day, createdAt: new Date().toISOString() });
      }
      safeLocalStorageSet(this.getStorageKey(), JSON.stringify(list));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_calendar_updated', { detail: day }));
      }
      return true;
    } catch {
      return false;
    }
  }

  public deleteCalendarDay(date: string): boolean {
    try {
      const list = this.getCalendarDays().filter(d => d.date !== date);
      safeLocalStorageSet(this.getStorageKey(), JSON.stringify(list));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('thcs_banbo_calendar_updated', { detail: { date, deleted: true } }));
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Lấy danh sách các thứ trong tuần có học theo từng buổi:
   * - Buổi Sáng: Thứ 2 -> Thứ 6 ([1, 2, 3, 4, 5])
   * - Buổi Chiều: Chỉ Thứ 2 và Thứ 3 ([1, 2])
   * - Thứ 4, 5, 6 buổi chiều & cả ngày Thứ 7, Chủ nhật: không học, không cần báo sĩ số.
   */
  public getMorningSchoolDaysWeekly(settings?: SchoolSettings): number[] {
    if (Array.isArray(settings?.morningSchoolDaysWeekly)) {
      return settings!.morningSchoolDaysWeekly!;
    }
    if (Array.isArray(settings?.schoolDaysWeekly)) {
      return settings!.schoolDaysWeekly!;
    }
    return DEFAULT_SETTINGS.morningSchoolDaysWeekly || [1, 2, 3, 4, 5];
  }

  public getAfternoonSchoolDaysWeekly(settings?: SchoolSettings): number[] {
    if (Array.isArray(settings?.afternoonSchoolDaysWeekly)) {
      return settings!.afternoonSchoolDaysWeekly!;
    }
    return DEFAULT_SETTINGS.afternoonSchoolDaysWeekly || [1, 2];
  }

  /**
   * Kiểm tra từng buổi (MORNING / AFTERNOON) của một ngày có lịch học & cần báo sĩ số hay không.
   */
  public isSessionAttendanceRequired(
    dateStr: string,
    session: SessionType,
    settings?: SchoolSettings
  ): SessionRequirementResult {
    const normSession = normalizeSession(session);
    const dayOfWeek = this.getDayOfWeek(dateStr);
    const dayOfWeekLabel = this.getDayOfWeekLabel(dayOfWeek);

    const morningDays = this.getMorningSchoolDaysWeekly(settings);
    const afternoonDays = this.getAfternoonSchoolDaysWeekly(settings);
    const afternoonEnabled = settings?.enableAfternoonSession !== false && settings?.attendanceRequiredAfternoon !== false;
    const morningEnabled = settings?.attendanceRequiredMorning !== false;

    // 1. Kiểm tra override trong schoolCalendar
    const override = this.getCalendarDay(dateStr);
    if (override) {
      if (normSession === 'MORNING') {
        const req = override.morningRequired !== undefined
          ? override.morningRequired
          : override.isAttendanceRequired;
        return {
          required: req,
          reason: req
            ? (override.title || 'Ngày học đặc biệt / học bù (Buổi Sáng)')
            : `${override.title || 'Ngày nghỉ'} – Không cần báo sĩ số Buổi Sáng`,
          dayType: override.dayType,
          title: override.title,
          dayOfWeek,
          dayOfWeekLabel,
        };
      } else {
        const defaultOverrideAfternoon = override.isAttendanceRequired
          ? (afternoonEnabled && afternoonDays.includes(dayOfWeek))
          : false;
        const req = override.afternoonRequired !== undefined
          ? override.afternoonRequired
          : defaultOverrideAfternoon;
        return {
          required: req,
          reason: req
            ? (override.title || 'Buổi Chiều có lịch học đặc biệt / học bù')
            : (override.isAttendanceRequired
              ? `Buổi Chiều ${dayOfWeekLabel} không học – không cần báo sĩ số`
              : `${override.title || 'Ngày nghỉ'} – Không cần báo sĩ số Buổi Chiều`),
          dayType: override.dayType,
          title: override.title,
          dayOfWeek,
          dayOfWeekLabel,
        };
      }
    }

    // 2. Chủ nhật luôn nghỉ
    if (dayOfWeek === 0) {
      return {
        required: false,
        reason: 'Chủ nhật – Cả ngày nghỉ, không cần báo sĩ số',
        dayType: 'NO_SCHOOL_DAY',
        title: 'Nghỉ Chủ nhật',
        dayOfWeek,
        dayOfWeekLabel,
      };
    }

    // 3. Thứ Bảy nghỉ (trừ khi bật học Thứ 7)
    if (dayOfWeek === 6) {
      const enableSat = settings?.enableSaturday || false;
      if (!enableSat) {
        return {
          required: false,
          reason: 'Thứ Bảy – Cả ngày nghỉ, không cần báo sĩ số',
          dayType: 'NO_SCHOOL_DAY',
          title: 'Nghỉ Thứ Bảy',
          dayOfWeek,
          dayOfWeekLabel,
        };
      }
      const satReq = normSession === 'MORNING'
        ? (morningEnabled && morningDays.includes(6))
        : (afternoonEnabled && afternoonDays.includes(6));
      return {
        required: satReq,
        reason: satReq
          ? `Thứ Bảy (${normSession === 'MORNING' ? 'Buổi Sáng' : 'Buổi Chiều'}) có lịch học`
          : `Thứ Bảy (${normSession === 'MORNING' ? 'Buổi Sáng' : 'Buổi Chiều'}) không học – không cần báo sĩ số`,
        dayType: satReq ? 'SCHOOL_DAY' : 'NO_SCHOOL_DAY',
        title: satReq ? 'Thứ Bảy có học' : 'Nghỉ Thứ Bảy',
        dayOfWeek,
        dayOfWeekLabel,
      };
    }

    // 4. Thứ Hai đến Thứ Sáu
    if (normSession === 'MORNING') {
      const req = morningEnabled && morningDays.includes(dayOfWeek);
      return {
        required: req,
        reason: req
          ? `Buổi Sáng ${dayOfWeekLabel} – Học chính khóa`
          : `Buổi Sáng ${dayOfWeekLabel} không có lịch học – không cần báo sĩ số`,
        dayType: req ? 'SCHOOL_DAY' : 'NO_SCHOOL_DAY',
        title: req ? 'Học chính khóa Buổi Sáng' : `Nghỉ Sáng ${dayOfWeekLabel}`,
        dayOfWeek,
        dayOfWeekLabel,
      };
    } else {
      const req = afternoonEnabled && afternoonDays.includes(dayOfWeek);
      return {
        required: req,
        reason: req
          ? `Buổi Chiều ${dayOfWeekLabel} – Học chính khóa`
          : `Buổi Chiều ${dayOfWeekLabel} không học – không cần báo sĩ số`,
        dayType: req ? 'SCHOOL_DAY' : 'NO_SCHOOL_DAY',
        title: req ? 'Học chính khóa Buổi Chiều' : `Nghỉ Chiều ${dayOfWeekLabel}`,
        dayOfWeek,
        dayOfWeekLabel,
      };
    }
  }

  /**
   * Trả về trạng thái lịch học của cả 2 buổi trong ngày
   */
  public getScheduledSessionsForDate(dateStr: string, settings?: SchoolSettings) {
    const morning = this.isSessionAttendanceRequired(dateStr, 'MORNING', settings);
    const afternoon = this.isSessionAttendanceRequired(dateStr, 'AFTERNOON', settings);
    return {
      morning,
      afternoon,
      hasAnySchoolSession: morning.required || afternoon.required,
      dayOfWeek: morning.dayOfWeek,
      dayOfWeekLabel: morning.dayOfWeekLabel,
    };
  }

  /**
   * Kiểm tra ngày này có ít nhất 1 buổi học cần báo sĩ số hay không.
   */
  public isAttendanceRequiredForDate(
    dateStr: string,
    settings?: SchoolSettings
  ): {
    required: boolean;
    reason: string;
    dayType: DayType;
    title?: string;
  } {
    const { morning, afternoon } = this.getScheduledSessionsForDate(dateStr, settings);
    if (morning.required || afternoon.required) {
      if (morning.required && afternoon.required) {
        return {
          required: true,
          reason: 'Ngày học chính khóa (Sáng & Chiều)',
          dayType: morning.dayType,
          title: morning.title,
        };
      }
      if (morning.required) {
        return {
          required: true,
          reason: `${morning.reason} (Chiều không học)`,
          dayType: morning.dayType,
          title: morning.title,
        };
      }
      return {
        required: true,
        reason: afternoon.reason,
        dayType: afternoon.dayType,
        title: afternoon.title,
      };
    }

    return {
      required: false,
      reason: morning.reason,
      dayType: morning.dayType,
      title: morning.title,
    };
  }
}

export const schoolCalendarService = new SchoolCalendarService();
