import * as XLSX from 'xlsx';
import {
  SessionType,
  PeriodSessionType,
  SessionAttendanceRateRecord,
  normalizeSession,
  normalizePeriodSession,
  getSessionDisplayName,
  getPeriodSessionDisplayName,
  AttendanceRecord,
} from '../types';
import { storageService } from './storageService';
import { dailyReportService } from './dailyReportService';
import { monthlyReportService } from './monthlyReportService';
import { teacherSubmissionService } from './teacherSubmissionService';
import { sessionAttendanceRateService } from './sessionAttendanceRateService';
import { formatVietnameseDate, getTodayDateString } from '../utils/formatters';

class ExcelExportService {
  /**
   * Helper to set column widths on a sheet
   */
  private setColWidths(ws: XLSX.WorkSheet, colWidths: number[]) {
    ws['!cols'] = colWidths.map(w => ({ wch: w }));
  }

  /**
   * Helper to write workbook to file
   */
  private saveWorkbook(wb: XLSX.WorkBook, filename: string) {
    XLSX.writeFile(wb, filename);
  }

  private getSessionRateStatusLabel(status: SessionAttendanceRateRecord['status']): string {
    switch (status) {
      case 'LOCKED':
        return 'Đã khóa';
      case 'OFFICIAL':
        return 'Chính thức (20/20 lớp)';
      case 'PRELIMINARY':
        return 'Sơ bộ';
      default:
        return 'Chưa có dữ liệu';
    }
  }

  /**
   * Export Daily Report with 6 SHEETS (Mục XXXVI - XLIII)
   * Sheet 1: TONG_HOP
   * Sheet 2: CHI_TIET_20_LOP
   * Sheet 3: HOC_SINH_VANG
   * Sheet 4: BAN_TRU
   * Sheet 5: NGOAI_TRU
   * Sheet 6: TIEN_DO_BAO_CAO
   */
  public exportDailyReportExcel(
    date: string = getTodayDateString(),
    session: SessionType = 'MORNING',
    userId: string = 'curr',
    userName: string = 'Phạm Ngọc Thúy'
  ): boolean {
    try {
      const normSession = normalizeSession(session);
      const sessionLabel = getSessionDisplayName(normSession);
      const rep = dailyReportService.getDailyAttendanceReport(date, normSession);
      const submissionData = teacherSubmissionService.getSubmissionProgress(date, normSession);
      const settings = storageService.getSettings();

      const wb = XLSX.utils.book_new();
      const isOfficial = rep.isOfficial;

      // -----------------------------------------------------------------
      // SHEET 1: TONG_HOP (Mục XXXVII)
      // -----------------------------------------------------------------
      const summaryData = [
        [settings.schoolName.toUpperCase(), '', '', 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM'],
        [`ĐƠN VỊ: ${settings.commune.toUpperCase()}, ${settings.province.toUpperCase()}`, '', '', 'Độc lập - Tự do - Hạnh phúc'],
        [],
        [
          isOfficial
            ? `BÁO CÁO SĨ SỐ HỌC SINH TOÀN TRƯỜNG – ${sessionLabel.toUpperCase()}`
            : `BÁO CÁO SĨ SỐ HỌC SINH SƠ BỘ (${rep.approvedClasses}/${rep.totalClasses} LỚP ĐÃ DUYỆT) – ${sessionLabel.toUpperCase()}`
        ],
        [`Ngày: ${formatVietnameseDate(date)} (Năm học: ${rep.schoolYearId})`],
        [`Trạng thái: ${isOfficial ? 'BÁO CÁO CHÍNH THỨC' : 'BÁO CÁO SƠ BỘ'} | Phiên bản: v${rep.reportVersion}`],
        [],
        ['CHỈ SỐ THỐNG KÊ', 'SỐ LƯỢNG / TỈ LỆ', 'ĐƠN VỊ TÍNH', 'GHI CHÚ'],
        ['Tổng số lớp học', rep.totalClasses, 'Lớp', '20 lớp từ Khối 6 đến Khối 9'],
        ['Số lớp đã gửi báo cáo', rep.submittedClasses, 'Lớp', `Đạt ${Math.round((rep.submittedClasses / rep.totalClasses) * 100)}%`],
        ['Số lớp đã được duyệt', rep.approvedClasses, 'Lớp', `Đạt ${Math.round((rep.approvedClasses / rep.totalClasses) * 100)}%`],
        ['Số lớp chưa báo cáo', rep.unsubmittedClassesCount, 'Lớp', rep.unapprovedClasses.length > 0 ? `Còn: ${rep.unapprovedClasses.join(', ')}` : 'Đã đủ 100%'],
        [],
        ['Tổng số học sinh toàn trường', rep.totalStudentsRoster, 'Học sinh', 'Theo danh sách chính thức'],
        ['Số học sinh được xác nhận từ các lớp duyệt', rep.confirmedStudents, 'Học sinh', 'Chỉ tính các lớp đã APPROVED/LOCKED'],
        ['Số học sinh CÓ MẶT', rep.presentCount, 'Học sinh', `Tỉ lệ: ${rep.attendanceRate}%`],
        ['Số học sinh VẮNG', rep.absentCount, 'Học sinh', ''],
        ['  - Vắng có phép', rep.excusedAbsentCount, 'Học sinh', 'Có đơn/tin nhắn xin phép'],
        ['  - Vắng không phép', rep.unexcusedAbsentCount, 'Học sinh', 'Không rõ lí do'],
        ['Số học sinh ĐI HỌC MUỘN', rep.lateCount, 'Học sinh', 'Vẫn được tính có mặt buổi học'],
        ['Số học sinh VỀ SỚM', rep.earlyLeaveCount, 'Học sinh', 'Vẫn được tính có mặt buổi học'],
        [],
        ['HỌC SINH BÁN TRÚ THEO DANH SÁCH', rep.boardingTotalRoster, 'Học sinh', ''],
        ['Bán trú có mặt', rep.boardingPresent, 'Học sinh', `Tỉ lệ có mặt: ${rep.boardingRate}%`],
        ['Bán trú vắng', rep.boardingAbsent, 'Học sinh', ''],
        [],
        ['HỌC SINH NGOẠI TRÚ THEO DANH SÁCH', rep.nonBoardingTotalRoster, 'Học sinh', ''],
        ['Ngoại trú có mặt', rep.nonBoardingPresent, 'Học sinh', `Tỉ lệ có mặt: ${rep.nonBoardingRate}%`],
        ['Ngoại trú vắng', rep.nonBoardingAbsent, 'Học sinh', ''],
        [],
        ['THÔNG TIN CHỐT BÁO CÁO'],
        ['Người lập / duyệt:', rep.finalizedBy || settings.adminName],
        ['Chức danh:', rep.finalizedByTitle || settings.adminTitle],
        ['Thời gian ghi nhận:', rep.finalizedAt || new Date().toLocaleString('vi-VN')],
      ];

      const wsSummary = XLSX.utils.aoa_to_sheet(summaryData);
      this.setColWidths(wsSummary, [35, 20, 15, 45]);
      XLSX.utils.book_append_sheet(wb, wsSummary, 'TONG_HOP');

      // -----------------------------------------------------------------
      // SHEET 2: CHI_TIET_20_LOP (Mục XXXVIII)
      // -----------------------------------------------------------------
      const detailHeaders = [
        'STT',
        'Khối',
        'Lớp',
        'GVCN',
        'Sĩ số',
        'Có mặt',
        'Vắng',
        'Có phép',
        'Không phép',
        'Đi muộn',
        'Bán trú tổng',
        'Bán trú có mặt',
        'Bán trú vắng',
        'Ngoại trú tổng',
        'Ngoại trú có mặt',
        'Ngoại trú vắng',
        'Trạng thái',
        'Thời gian gửi',
        'Thời gian duyệt',
      ];

      const detailRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`BẢNG CHI TIẾT SĨ SỐ 20 LỚP – NGÀY ${formatVietnameseDate(date)} (${sessionLabel})`],
        [],
        detailHeaders,
      ];

      rep.classRows.forEach(c => {
        detailRows.push([
          c.stt,
          `Khối ${c.grade}`,
          c.className,
          c.teacherName,
          c.totalStudents,
          c.presentCount,
          c.absentCount,
          c.excusedAbsentCount,
          c.unexcusedAbsentCount,
          c.lateCount,
          c.boardingTotal,
          c.boardingPresent,
          c.boardingAbsent,
          c.nonBoardingTotal,
          c.nonBoardingPresent,
          c.nonBoardingAbsent,
          c.statusText,
          c.submittedAt || '--',
          c.approvedAt || '--',
        ]);
      });

      const wsDetail = XLSX.utils.aoa_to_sheet(detailRows);
      this.setColWidths(wsDetail, [6, 10, 8, 20, 8, 8, 8, 8, 10, 8, 12, 14, 12, 12, 14, 12, 15, 15, 15]);
      wsDetail['!views'] = [{ state: 'frozen', ySplit: 4 }];
      wsDetail['!autofilter'] = { ref: `A4:S${detailRows.length}` };
      XLSX.utils.book_append_sheet(wb, wsDetail, 'CHI_TIET_20_LOP');

      // -----------------------------------------------------------------
      // SHEET 3: HOC_SINH_VANG (Mục XXXIX)
      // -----------------------------------------------------------------
      const absentHeaders = [
        'STT',
        'Họ và tên',
        'Mã học sinh',
        'Lớp',
        'Khối',
        'Diện học sinh',
        'Loại vắng',
        'Lí do vắng',
        'Ngày',
        'Buổi',
        'Ghi chú',
      ];

      const absentRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`DANH SÁCH HỌC SINH VẮNG NGÀY ${formatVietnameseDate(date)} (${sessionLabel})`],
        [],
        absentHeaders,
      ];

      if (rep.absentRecords.length === 0) {
        absentRows.push(['', 'Không có học sinh vắng trong các lớp đã duyệt', '', '', '', '', '', '', '', '', '']);
      } else {
        rep.absentRecords.forEach((rec, idx) => {
          const st = String(rec.status).toUpperCase();
          const absenceTypeLabel =
            st === 'ABSENT_EXCUSED' || (st === 'OTHER' && rec.absenceType === 'excused')
              ? 'Có phép'
              : 'Không phép';

          absentRows.push([
            idx + 1,
            rec.studentName,
            rec.studentCode || '',
            rec.className,
            `Khối ${rec.grade}`,
            rec.boardingType === 'BOARDING' ? 'Bán trú' : 'Ngoại trú',
            absenceTypeLabel,
            rec.reason || 'Chưa rõ',
            rec.date,
            getSessionDisplayName(rec.session),
            rec.note || '',
          ]);
        });
      }

      const wsAbsent = XLSX.utils.aoa_to_sheet(absentRows);
      this.setColWidths(wsAbsent, [6, 22, 12, 8, 8, 12, 12, 22, 12, 12, 25]);
      wsAbsent['!views'] = [{ state: 'frozen', ySplit: 4 }];
      wsAbsent['!autofilter'] = { ref: `A4:K${absentRows.length}` };
      XLSX.utils.book_append_sheet(wb, wsAbsent, 'HOC_SINH_VANG');

      // -----------------------------------------------------------------
      // SHEET 4: BAN_TRU (Mục XL)
      // -----------------------------------------------------------------
      const boardingHeaders = ['STT', 'Lớp', 'Khối', 'GVCN', 'Số bán trú theo DS', 'Có mặt', 'Vắng', 'Tỉ lệ có mặt (%)'];
      const boardingRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`BÁO CÁO HỌC SINH BÁN TRÚ NGÀY ${formatVietnameseDate(date)} (${sessionLabel})`],
        [],
        boardingHeaders,
      ];

      rep.classRows.forEach(c => {
        const rate =
          c.boardingTotal > 0 && typeof c.boardingPresent === 'number'
            ? `${Math.round((c.boardingPresent / c.boardingTotal) * 100)}%`
            : typeof c.boardingPresent === 'number'
            ? '100%'
            : '--';

        boardingRows.push([
          c.stt,
          c.className,
          `Khối ${c.grade}`,
          c.teacherName,
          c.boardingTotal,
          c.boardingPresent,
          c.boardingAbsent,
          rate,
        ]);
      });

      const wsBoarding = XLSX.utils.aoa_to_sheet(boardingRows);
      this.setColWidths(wsBoarding, [6, 8, 10, 20, 20, 12, 12, 15]);
      wsBoarding['!views'] = [{ state: 'frozen', ySplit: 4 }];
      XLSX.utils.book_append_sheet(wb, wsBoarding, 'BAN_TRU');

      // -----------------------------------------------------------------
      // SHEET 5: NGOAI_TRU (Mục XLI)
      // -----------------------------------------------------------------
      const dayHeaders = ['STT', 'Lớp', 'Khối', 'GVCN', 'Số ngoại trú theo DS', 'Có mặt', 'Vắng', 'Tỉ lệ có mặt (%)'];
      const dayRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`BÁO CÁO HỌC SINH NGOẠI TRÚ NGÀY ${formatVietnameseDate(date)} (${sessionLabel})`],
        [],
        dayHeaders,
      ];

      rep.classRows.forEach(c => {
        const rate =
          c.nonBoardingTotal > 0 && typeof c.nonBoardingPresent === 'number'
            ? `${Math.round((c.nonBoardingPresent / c.nonBoardingTotal) * 100)}%`
            : typeof c.nonBoardingPresent === 'number'
            ? '100%'
            : '--';

        dayRows.push([
          c.stt,
          c.className,
          `Khối ${c.grade}`,
          c.teacherName,
          c.nonBoardingTotal,
          c.nonBoardingPresent,
          c.nonBoardingAbsent,
          rate,
        ]);
      });

      const wsDay = XLSX.utils.aoa_to_sheet(dayRows);
      this.setColWidths(wsDay, [6, 8, 10, 20, 20, 12, 12, 15]);
      wsDay['!views'] = [{ state: 'frozen', ySplit: 4 }];
      XLSX.utils.book_append_sheet(wb, wsDay, 'NGOAI_TRU');

      // -----------------------------------------------------------------
      // SHEET 6: TIEN_DO_BAO_CAO (Mục XLII)
      // -----------------------------------------------------------------
      const progressHeaders = [
        'STT',
        'Lớp',
        'Khối',
        'GVCN',
        'Số điện thoại',
        'Hạn chót',
        'Thời gian gửi',
        'Đúng hạn / Trễ',
        'Số phút trễ',
        'Số lần chỉnh sửa',
        'Thời gian duyệt',
        'Trạng thái',
      ];

      const progressRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`TIẾN ĐỘ BÁO CÁO SĨ SỐ GVCN NGÀY ${formatVietnameseDate(date)} (${sessionLabel})`],
        [],
        progressHeaders,
      ];

      submissionData.items.forEach(item => {
        progressRows.push([
          item.stt,
          item.className,
          `Khối ${item.grade}`,
          item.teacherName,
          item.teacherPhone || '',
          item.deadline,
          item.submittedAt,
          item.isSubmitted ? (item.isLate ? 'Nộp muộn' : 'Đúng hạn') : 'Chưa nộp',
          item.lateByMinutes > 0 ? item.lateByMinutes : 0,
          item.revisionCount,
          item.approvedAt,
          item.status,
        ]);
      });

      const wsProgress = XLSX.utils.aoa_to_sheet(progressRows);
      this.setColWidths(wsProgress, [6, 8, 10, 20, 14, 10, 14, 14, 12, 14, 14, 16]);
      wsProgress['!views'] = [{ state: 'frozen', ySplit: 4 }];
      XLSX.utils.book_append_sheet(wb, wsProgress, 'TIEN_DO_BAO_CAO');

      // Filename format (Mục XXXVI, LVI)
      const prefix = isOfficial ? 'Bao_cao_si_so_THCS_Ban_Bo' : 'Bao_cao_si_so_SO_BO_THCS_Ban_Bo';
      const fileName = `${prefix}_${date}_${normSession}.xlsx`;

      this.saveWorkbook(wb, fileName);

      // Audit Log (Mục LXXXIX)
      storageService.addAuditLog(
        userName,
        `Xuất file Excel báo cáo ngày ${date} (${sessionLabel}, ${isOfficial ? 'Chính thức' : 'Sơ bộ'}, 6 sheets)`,
        'report',
        'EXPORT_SCHOOL_REPORT'
      );

      return true;
    } catch (err) {
      console.error('Excel Export Error:', err);
      return false;
    }
  }

  /**
   * Export Monthly Excel Report with 6 SHEETS
   * Supports COMBINED (Cả tháng = Sáng T2-T6 + Chiều T2-T3), MORNING, or AFTERNOON
   * Sheet 1: TONG_HOP_THANG
   * Sheet 2: THEO_LOP
   * Sheet 3: HOC_SINH_VANG
   * Sheet 4: BAN_TRU
   * Sheet 5: NGOAI_TRU
   * Sheet 6: TI_LE_TUNG_BUOI
   */
  public exportMonthlyReportExcel(
    year: number,
    month: number,
    userName: string = 'Phạm Ngọc Thúy',
    sessionMode: PeriodSessionType = 'COMBINED'
  ): boolean {
    try {
      const normMode = normalizePeriodSession(sessionMode);
      const settings = storageService.getSettings();
      const wb = XLSX.utils.book_new();

      const combinedData =
        normMode === 'COMBINED'
          ? monthlyReportService.getMonthlyCombinedAttendance(year, month)
          : null;
      const singleData =
        normMode !== 'COMBINED'
          ? monthlyReportService.getMonthlyAttendance(year, month, 3, undefined, undefined, normMode)
          : null;

      const activeData = combinedData || singleData!;
      const modeTitle = getPeriodSessionDisplayName(normMode);

      // Sheet 1: TONG_HOP_THANG
      const summaryRows: any[][] = [
        [settings.schoolName.toUpperCase()],
        [`BÁO CÁO CHUYÊN CẦN THÁNG ${month}/${year} – ${modeTitle}`],
        [],
        ['CHỈ SỐ', 'SỐ LIỆU', 'GHI CHÚ'],
      ];

      if (combinedData) {
        summaryRows.push(
          ['Số buổi Sáng theo lịch (Thứ 2 – Thứ 6)', combinedData.morningScheduledDaysCount, 'Buổi sáng học từ T2 đến T6'],
          ['Số buổi Chiều theo lịch (Thứ 2 – Thứ 3)', combinedData.afternoonScheduledDaysCount, 'Buổi chiều chỉ học T2 và T3'],
          ['Tổng số buổi học theo lịch trong tháng', combinedData.totalScheduledSessionsCount, 'Không tính chiều T4–T6, T7, CN, lễ'],
          ['Tỉ lệ chuyên cần BUỔI SÁNG (T2–T6)', `${combinedData.morningAttendanceRate.toFixed(1)}%`, `${combinedData.morningSummary.totalPresentSessions}/${combinedData.morningSummary.totalExpectedSessions} lượt`],
          ['Tỉ lệ chuyên cần BUỔI CHIỀU (T2–T3)', `${combinedData.afternoonAttendanceRate.toFixed(1)}%`, `${combinedData.afternoonSummary.totalPresentSessions}/${combinedData.afternoonSummary.totalExpectedSessions} lượt`],
          ['TỔNG HỢP TỈ LỆ CHUYÊN CẦN CẢ THÁNG', `${combinedData.combinedAttendanceRate.toFixed(1)}%`, 'Tính gộp toàn bộ buổi Sáng + buổi Chiều theo lịch'],
        );
      } else if (singleData) {
        summaryRows.push(
          [`Số buổi ${normMode === 'AFTERNOON' ? 'Chiều (T2–T3)' : 'Sáng (T2–T6)'} theo lịch`, singleData.schoolDaysCount, 'Không tính buổi nghỉ/lễ'],
          [`Tỉ lệ chuyên cần ${modeTitle}`, `${singleData.attendanceRate.toFixed(1)}%`, '']
        );
      }

      summaryRows.push(
        ['Tổng lượt dự kiến có mặt', activeData.totalExpectedSessions, 'Lượt học sinh'],
        ['Tổng lượt thực tế có mặt', activeData.totalPresentSessions, 'Lượt học sinh'],
        ['Tổng lượt vắng', activeData.totalAbsentSessions, 'Lượt học sinh'],
        ['  - Vắng có phép', activeData.totalExcusedSessions, 'Lượt học sinh'],
        ['  - Vắng không phép', activeData.totalUnexcusedSessions, 'Lượt học sinh'],
        ['Tổng lượt đi học muộn', activeData.totalLateCount, 'Lượt'],
        ['Tỉ lệ bán trú có mặt', `${activeData.boardingRate.toFixed(1)}%`, `${activeData.boardingPresent}/${activeData.boardingExpected} lượt`],
        ['Số học sinh có phát sinh nghỉ', activeData.studentsWithAbsenceCount, 'Học sinh'],
      );

      const wsSum = XLSX.utils.aoa_to_sheet(summaryRows);
      this.setColWidths(wsSum, [38, 18, 42]);
      XLSX.utils.book_append_sheet(wb, wsSum, 'TONG_HOP_THANG');

      // Sheet 2: THEO_LOP
      const classHeaders = combinedData
        ? [
            'Lớp',
            'Khối',
            'GVCN',
            'Sĩ số',
            'Số buổi ghi nhận',
            'Buổi Sáng (%)',
            'Buổi Chiều (%)',
            'Cả tháng (%)',
            'Lượt dự kiến',
            'Lượt có mặt',
            'Lượt vắng',
            'Có phép',
            'Không phép',
            'Đi muộn',
          ]
        : [
            'Lớp',
            'Khối',
            'GVCN',
            'Sĩ số',
            'Số buổi ghi nhận',
            'Lượt dự kiến',
            'Lượt có mặt',
            'Lượt vắng',
            'Có phép',
            'Không phép',
            'Đi muộn',
            'Tỉ lệ chuyên cần (%)',
          ];

      const classRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`THỐNG KÊ CHUYÊN CẦN 20 LỚP THÁNG ${month}/${year} (${modeTitle})`],
        [],
        classHeaders,
      ];

      if (combinedData) {
        combinedData.classStats.forEach(c => {
          classRows.push([
            c.className,
            `Khối ${c.grade}`,
            c.teacherName,
            c.totalStudents,
            c.schoolDaysCount,
            `${c.morningAttendanceRate.toFixed(1)}%`,
            c.afternoonExpected > 0 ? `${c.afternoonAttendanceRate.toFixed(1)}%` : '--',
            `${c.attendanceRate.toFixed(1)}%`,
            c.expectedSessions,
            c.presentSessions,
            c.absentSessions,
            c.excusedSessions,
            c.unexcusedSessions,
            c.lateCount,
          ]);
        });
      } else if (singleData) {
        singleData.classStats.forEach(c => {
          classRows.push([
            c.className,
            `Khối ${c.grade}`,
            c.teacherName,
            c.totalStudents,
            c.schoolDaysCount,
            c.expectedSessions,
            c.presentSessions,
            c.absentSessions,
            c.excusedSessions,
            c.unexcusedSessions,
            c.lateCount,
            `${c.attendanceRate.toFixed(1)}%`,
          ]);
        });
      }

      const wsClasses = XLSX.utils.aoa_to_sheet(classRows);
      this.setColWidths(
        wsClasses,
        combinedData
          ? [8, 10, 20, 8, 16, 14, 14, 14, 14, 14, 12, 10, 12, 10]
          : [8, 10, 20, 8, 16, 14, 14, 12, 10, 12, 10, 18]
      );
      wsClasses['!views'] = [{ state: 'frozen', ySplit: 4 }];
      XLSX.utils.book_append_sheet(wb, wsClasses, 'THEO_LOP');

      // Sheet 3: HOC_SINH_VANG
      const absentHeaders = [
        'STT',
        'Họ và tên',
        'Mã học sinh',
        'Lớp',
        'Diện học sinh',
        'Tổng lượt vắng',
        'Có phép',
        'Không phép',
        'Đi muộn',
        'Ngày vắng gần nhất',
        'Lí do gần nhất',
      ];
      const absentRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`DANH SÁCH HỌC SINH CÓ PHÁT SINH VẮNG THÁNG ${month}/${year} (${modeTitle})`],
        [],
        absentHeaders,
      ];
      activeData.frequentAbsentStudents.forEach((st, idx) => {
        absentRows.push([
          idx + 1,
          st.studentName,
          st.studentCode,
          st.className,
          st.boardingType,
          st.totalAbsent,
          st.excusedCount,
          st.unexcusedCount,
          st.lateCount,
          st.lastAbsentDate,
          st.lastReason || '',
        ]);
      });
      const wsAbsent = XLSX.utils.aoa_to_sheet(absentRows);
      this.setColWidths(wsAbsent, [6, 22, 12, 8, 12, 14, 10, 12, 10, 16, 22]);
      wsAbsent['!views'] = [{ state: 'frozen', ySplit: 4 }];
      XLSX.utils.book_append_sheet(wb, wsAbsent, 'HOC_SINH_VANG');

      // Sheet 4: BAN_TRU
      const boardingHeaders = ['Lớp', 'Khối', 'GVCN', 'Lượt bán trú dự kiến', 'Lượt có mặt', 'Lượt vắng', 'Tỉ lệ (%)'];
      const boardingRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`BÁO CÁO BÁN TRÚ THÁNG ${month}/${year} (${modeTitle})`],
        [],
        boardingHeaders,
      ];
      activeData.classStats.forEach(c => {
        const rate = c.boardingExpected > 0 ? `${Math.round((c.boardingPresent / c.boardingExpected) * 100)}%` : '100%';
        boardingRows.push([c.className, `Khối ${c.grade}`, c.teacherName, c.boardingExpected, c.boardingPresent, c.boardingAbsent, rate]);
      });
      const wsBoarding = XLSX.utils.aoa_to_sheet(boardingRows);
      this.setColWidths(wsBoarding, [8, 10, 20, 18, 14, 12, 12]);
      XLSX.utils.book_append_sheet(wb, wsBoarding, 'BAN_TRU');

      // Sheet 5: NGOAI_TRU
      const dayHeaders = ['Lớp', 'Khối', 'GVCN', 'Sĩ số ngoại trú (BQ)', 'Lượt dự kiến', 'Lượt có mặt', 'Lượt vắng', 'Tỉ lệ (%)'];
      const dayRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`BÁO CÁO NGOẠI TRÚ THÁNG ${month}/${year} (${modeTitle})`],
        [],
        dayHeaders,
      ];
      activeData.classStats.forEach(c => {
        const nbExp = c.expectedSessions - c.boardingExpected;
        const nbPres = c.presentSessions - c.boardingPresent;
        const nbAbs = c.absentSessions - c.boardingAbsent;
        const rate = nbExp > 0 ? `${Math.round((nbPres / nbExp) * 100)}%` : '100%';
        const avgBoarding = c.schoolDaysCount > 0 ? Math.round(c.boardingExpected / c.schoolDaysCount) : 0;
        dayRows.push([
          c.className,
          `Khối ${c.grade}`,
          c.teacherName,
          Math.max(0, c.totalStudents - avgBoarding),
          nbExp,
          nbPres,
          nbAbs,
          rate,
        ]);
      });
      const wsDay = XLSX.utils.aoa_to_sheet(dayRows);
      this.setColWidths(wsDay, [8, 10, 20, 18, 14, 14, 12, 12]);
      XLSX.utils.book_append_sheet(wb, wsDay, 'NGOAI_TRU');

      // Sheet 6: TI_LE_TUNG_BUOI
      let sessionLedger = sessionAttendanceRateService.rebuildMonthSessionRates(year, month, userName);
      if (normMode !== 'COMBINED') {
        sessionLedger = sessionLedger.filter(r => r.session === normMode);
      }
      const ledgerHeaders = [
        'STT',
        'Ngày',
        'Thứ',
        'Buổi',
        'Lịch học',
        'Lớp duyệt',
        'Sĩ số XN',
        'Có mặt',
        'Vắng',
        'Có phép',
        'Không phép',
        'Đi muộn',
        'Tỉ lệ chuyên cần (%)',
        'Tỉ lệ vắng (%)',
        'Trạng thái',
        'Ghi chú',
      ];
      const ledgerRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`SỔ THEO DÕI TỈ LỆ CHUYÊN CẦN TỪNG BUỔI THÁNG ${month}/${year} (${modeTitle})`],
        [],
        ledgerHeaders,
      ];
      sessionLedger.forEach((rec, idx) => {
        ledgerRows.push([
          idx + 1,
          rec.date,
          rec.dayOfWeekLabel,
          rec.sessionLabel,
          rec.isScheduledSession ? 'Có lịch học' : 'Ngoài lịch chuẩn',
          `${rec.approvedClasses}/${rec.totalClasses}`,
          rec.confirmedStudents,
          rec.presentCount,
          rec.absentCount,
          rec.excusedAbsentCount,
          rec.unexcusedAbsentCount,
          rec.lateCount,
          rec.confirmedStudents > 0 ? `${rec.attendanceRate.toFixed(1)}%` : '--',
          rec.confirmedStudents > 0 ? `${rec.absentRate.toFixed(1)}%` : '--',
          this.getSessionRateStatusLabel(rec.status),
          rec.scheduleReason || '',
        ]);
      });
      const wsLedger = XLSX.utils.aoa_to_sheet(ledgerRows);
      this.setColWidths(wsLedger, [6, 12, 12, 12, 16, 12, 10, 10, 8, 10, 12, 10, 18, 14, 22, 28]);
      wsLedger['!views'] = [{ state: 'frozen', ySplit: 4 }];
      wsLedger['!autofilter'] = { ref: `A4:P${ledgerRows.length}` };
      XLSX.utils.book_append_sheet(wb, wsLedger, 'TI_LE_TUNG_BUOI');

      const fileName = `Bao_cao_chuyen_can_THCS_Ban_Bo_${year}-${String(month).padStart(2, '0')}_${normMode}.xlsx`;
      this.saveWorkbook(wb, fileName);

      storageService.addAuditLog(
        userName,
        `Xuất file Excel báo cáo chuyên cần Tháng ${month}/${year} (${modeTitle}, 6 sheets)`,
        'report',
        'EXPORT_SCHOOL_REPORT'
      );
      return true;
    } catch (err) {
      console.error('Monthly Excel export error:', err);
      return false;
    }
  }

  /**
   * Export Sổ Lưu Tỉ Lệ Chuyên Cần Từng Buổi (Sheet 1: TI_LE_TUNG_BUOI, Sheet 2: CHI_TIET_LOP_TUNG_BUOI)
   */
  public exportSessionRatesLedgerExcel(
    records: SessionAttendanceRateRecord[],
    titleLabel: string = 'TOAN_BO',
    userName: string = 'Phạm Ngọc Thúy'
  ): boolean {
    try {
      const settings = storageService.getSettings();
      const wb = XLSX.utils.book_new();

      const sorted = [...records].sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return a.session === 'MORNING' ? -1 : 1;
      });

      const summaryHeaders = [
        'STT',
        'Ngày',
        'Thứ',
        'Buổi',
        'Lịch học',
        'Lớp duyệt',
        'Sĩ số XN',
        'Có mặt',
        'Vắng',
        'Có phép',
        'Không phép',
        'Đi muộn',
        'Tỉ lệ chuyên cần (%)',
        'Tỉ lệ vắng (%)',
        'Bán trú (%)',
        'Trạng thái',
        'Cập nhật lúc',
      ];
      const summaryRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`SỔ LƯU TỈ LỆ CHUYÊN CẦN TỪNG BUỔI (${titleLabel})`],
        [],
        summaryHeaders,
      ];

      sorted.forEach((rec, idx) => {
        summaryRows.push([
          idx + 1,
          rec.date,
          rec.dayOfWeekLabel,
          rec.sessionLabel,
          rec.isScheduledSession ? 'Có lịch học' : 'Ngoài lịch',
          `${rec.approvedClasses}/${rec.totalClasses}`,
          rec.confirmedStudents,
          rec.presentCount,
          rec.absentCount,
          rec.excusedAbsentCount,
          rec.unexcusedAbsentCount,
          rec.lateCount,
          rec.confirmedStudents > 0 ? `${rec.attendanceRate.toFixed(1)}%` : '--',
          rec.confirmedStudents > 0 ? `${rec.absentRate.toFixed(1)}%` : '--',
          rec.boardingTotal > 0 ? `${rec.boardingRate.toFixed(1)}%` : '--',
          this.getSessionRateStatusLabel(rec.status),
          rec.updatedAt,
        ]);
      });

      const wsSummary = XLSX.utils.aoa_to_sheet(summaryRows);
      this.setColWidths(wsSummary, [6, 12, 12, 12, 14, 12, 10, 10, 8, 10, 12, 10, 18, 14, 14, 22, 20]);
      wsSummary['!views'] = [{ state: 'frozen', ySplit: 4 }];
      wsSummary['!autofilter'] = { ref: `A4:Q${summaryRows.length}` };
      XLSX.utils.book_append_sheet(wb, wsSummary, 'TI_LE_TUNG_BUOI');

      // Sheet 2: Chi tiết theo lớp cho từng buổi đã có dữ liệu
      const classHeaders = [
        'Ngày',
        'Thứ',
        'Buổi',
        'Khối',
        'Lớp',
        'GVCN',
        'Sĩ số',
        'Có mặt',
        'Vắng',
        'Có phép',
        'Không phép',
        'Đi muộn',
        'Tỉ lệ chuyên cần (%)',
        'Trạng thái lớp',
      ];
      const classDetailRows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`CHI TIẾT TỈ LỆ CHUYÊN CẦN THEO LỚP TỪNG BUỔI (${titleLabel})`],
        [],
        classHeaders,
      ];

      sorted
        .filter(r => r.status !== 'NO_DATA' && r.classRates && r.classRates.length > 0)
        .forEach(rec => {
          rec.classRates.forEach(c => {
            classDetailRows.push([
              rec.date,
              rec.dayOfWeekLabel,
              rec.sessionLabel,
              `Khối ${c.grade}`,
              c.className,
              c.teacherName,
              c.totalStudents,
              c.presentCount,
              c.absentCount,
              c.excusedAbsentCount,
              c.unexcusedAbsentCount,
              c.lateCount,
              `${c.attendanceRate.toFixed(1)}%`,
              c.status,
            ]);
          });
        });

      const wsClasses = XLSX.utils.aoa_to_sheet(classDetailRows);
      this.setColWidths(wsClasses, [12, 12, 12, 10, 8, 20, 8, 10, 8, 10, 12, 10, 18, 18]);
      wsClasses['!views'] = [{ state: 'frozen', ySplit: 4 }];
      XLSX.utils.book_append_sheet(wb, wsClasses, 'CHI_TIET_LOP_TUNG_BUOI');

      const safeLabel = titleLabel.replace(/[^a-zA-Z0-9_-]+/g, '_');
      const fileName = `So_ti_le_tung_buoi_THCS_Ban_Bo_${safeLabel}_${getTodayDateString()}.xlsx`;
      this.saveWorkbook(wb, fileName);

      storageService.addAuditLog(
        userName,
        `Xuất Excel Sổ tỉ lệ chuyên cần từng buổi (${sorted.length} buổi)`,
        'report',
        'EXPORT_SCHOOL_REPORT'
      );
      return true;
    } catch (err) {
      console.error('Session rate ledger Excel export error:', err);
      return false;
    }
  }

  /**
   * Export Absent Students List (Mục LXXII)
   * File: Danh_sach_hoc_sinh_vang_YYYY-MM-DD.xlsx
   */
  public exportAbsentStudentsExcel(
    date: string = getTodayDateString(),
    absentRecords: AttendanceRecord[],
    userName: string = 'Phạm Ngọc Thúy'
  ): boolean {
    try {
      const settings = storageService.getSettings();
      const wb = XLSX.utils.book_new();

      const headers = [
        'STT',
        'Họ và tên',
        'Mã học sinh',
        'Lớp',
        'Khối',
        'Diện học sinh',
        'Phân loại vắng',
        'Lí do vắng',
        'Ngày',
        'Buổi',
        'Ghi chú',
      ];

      const rows: any[] = [
        [settings.schoolName.toUpperCase()],
        [`DANH SÁCH HỌC SINH VẮNG NGÀY ${formatVietnameseDate(date)}`],
        [],
        headers,
      ];

      absentRecords.forEach((rec, idx) => {
        const st = String(rec.status).toUpperCase();
        const typeLabel =
          st === 'ABSENT_EXCUSED' || (st === 'OTHER' && rec.absenceType === 'excused')
            ? 'Có phép'
            : 'Không phép';

        rows.push([
          idx + 1,
          rec.studentName,
          rec.studentCode || '',
          rec.className,
          `Khối ${rec.grade}`,
          rec.boardingType === 'BOARDING' ? 'Bán trú' : 'Ngoại trú',
          typeLabel,
          rec.reason || 'Chưa rõ',
          rec.date,
          getSessionDisplayName(rec.session),
          rec.note || '',
        ]);
      });

      const ws = XLSX.utils.aoa_to_sheet(rows);
      this.setColWidths(ws, [6, 22, 12, 8, 8, 12, 14, 24, 12, 12, 25]);
      ws['!views'] = [{ state: 'frozen', ySplit: 4 }];
      ws['!autofilter'] = { ref: `A4:K${rows.length}` };

      XLSX.utils.book_append_sheet(wb, ws, 'HOC_SINH_VANG');
      const fileName = `Danh_sach_hoc_sinh_vang_${date}.xlsx`;
      this.saveWorkbook(wb, fileName);

      storageService.addAuditLog(userName, `Xuất file Excel danh sách học sinh vắng ngày ${date}`, 'report', 'EXPORT_ABSENT_STUDENTS');
      return true;
    } catch (err) {
      console.error('Absent Excel export error:', err);
      return false;
    }
  }
}

export const excelExportService = new ExcelExportService();
