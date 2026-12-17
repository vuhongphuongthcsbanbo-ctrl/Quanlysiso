import { AttendanceRecord, SessionType, normalizeSession } from '../types';
import { getVietnamDateString } from '../utils/vietnamTime';

export interface AttendanceDraft {
  classId: string;
  date: string;
  session: SessionType;
  records: AttendanceRecord[];
  notes?: string;
  savedAt: string;
}

const DRAFT_STORAGE_PREFIX = 'thcs_banbo_attendance_draft_';

export const draftService = {
  getDraftKey(classId: string, date: string, session: SessionType = 'MORNING'): string {
    return `${DRAFT_STORAGE_PREFIX}${classId}_${date}_${normalizeSession(session)}`;
  },

  pruneOldDrafts(keepDate?: string): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const activeDate = keepDate || getVietnamDateString();
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(DRAFT_STORAGE_PREFIX) && !k.includes(`_${activeDate}_`)) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach(k => localStorage.removeItem(k));
    } catch {
      // Ignore
    }
  },

  saveDraft(
    classId: string,
    date: string,
    session: SessionType,
    records: AttendanceRecord[],
    notes?: string
  ): void {
    try {
      const key = this.getDraftKey(classId, date, session);
      const changedRecords = (records || []).filter(r => {
        if (!r) return false;
        const st = String(r.status || 'PRESENT').toUpperCase();
        return st !== 'PRESENT' || Boolean(r.reason || r.reasonDetail || r.note || r.absenceType);
      });
      const hasNotes = Boolean(notes && notes.trim().length > 0);

      if (changedRecords.length === 0 && !hasNotes) {
        localStorage.removeItem(key);
        return;
      }

      this.pruneOldDrafts(date);

      const draft: AttendanceDraft = {
        classId,
        date,
        session,
        records: changedRecords,
        notes,
        savedAt: new Date().toISOString(),
      };
      localStorage.setItem(key, JSON.stringify(draft));
    } catch {
      // Storage error silent fallback
    }
  },

  getDraft(classId: string, date: string, session: SessionType = 'morning'): AttendanceDraft | null {
    try {
      const key = this.getDraftKey(classId, date, session);
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  },

  clearDraft(classId: string, date: string, session: SessionType = 'morning'): void {
    try {
      const key = this.getDraftKey(classId, date, session);
      localStorage.removeItem(key);
    } catch {
      // Ignore
    }
  },
};

