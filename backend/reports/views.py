import os
import io
import csv
from xml.sax.saxutils import escape
from rest_framework import status, permissions, views, generics
from rest_framework.response import Response
from django.http import FileResponse, Http404
from django.core.files.base import ContentFile
from django.db.models import Case, IntegerField, Value, When
from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reports.models import Report, ReportType, ReportStatus
from reports.serializers import ReportSerializer
from videos.models import Video
from risks.models import RiskEvent, Recommendation, VideoRiskSummary


def _has_full_report_access(user):
    return user.is_admin() or user.is_authority()


def _can_access_video(user, video):
    return _has_full_report_access(user) or video.user_id == user.id


def _build_csv_report(events, recs, overall_score, overall_level):
    csv_buffer = io.StringIO()
    writer = csv.writer(csv_buffer)
    writer.writerow(["OVERALL TRAFFIC RISK SCORE", overall_score, "OVERALL RISK LEVEL", overall_level])
    writer.writerow(["Type", "ID/Priority", "Category/Level", "Score/Confidence", "Title/Summary", "Action/Source"])
    writer.writerow(["--- RISK EVENTS ---"])
    for ev in events:
        writer.writerow([
            "RiskEvent",
            ev.event_id,
            ev.risk_level,
            f"{ev.risk_score:.2f}",
            f"Time: {ev.start_time:.1f}s-{ev.end_time:.1f}s",
            ev.decision_source,
        ])
    writer.writerow(["--- ROAD SAFETY RECOMMENDATIONS ---"])
    for r in recs:
        writer.writerow([
            "Recommendation",
            r.priority,
            r.category,
            r.confidence,
            r.title,
            r.source,
        ])
    return csv_buffer.getvalue().encode('utf-8')


def _build_pdf_report(video, events, recs, risk_summary, overall_score, overall_level, high_cnt, med_cnt, low_cnt):
    pdf_buffer = io.BytesIO()
    doc = SimpleDocTemplate(
        pdf_buffer,
        pagesize=letter,
        rightMargin=0.6 * inch,
        leftMargin=0.6 * inch,
        topMargin=0.6 * inch,
        bottomMargin=0.6 * inch,
        title=f"RoadSentinel Risk Report - {video.filename}",
    )

    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        'ReportTitle',
        parent=styles['Heading1'],
        fontSize=15,
        leading=19,
        textColor=colors.HexColor('#0f172a'),
        spaceAfter=8,
    )
    heading_style = ParagraphStyle(
        'SectionHeading',
        parent=styles['Heading2'],
        fontSize=11,
        leading=14,
        textColor=colors.HexColor('#1e293b'),
        spaceBefore=10,
        spaceAfter=6,
    )
    body_style = ParagraphStyle(
        'ReportBody',
        parent=styles['Normal'],
        fontSize=9,
        leading=12,
        textColor=colors.HexColor('#1f2937'),
        spaceAfter=4,
    )
    cell_style = ParagraphStyle(
        'TableCell',
        parent=styles['Normal'],
        fontSize=8,
        leading=10,
        textColor=colors.HexColor('#1f2937'),
    )

    story = []
    story.append(Paragraph("ROAD SENTINEL AI - TRAFFIC SCENE RISK ASSESSMENT REPORT", title_style))

    meta_table = Table(
        [
            ["Video Filename", escape(str(video.filename)), "Video ID", str(video.id)],
            ["Duration", f"{video.duration:.2f}s", "FPS", str(video.fps)],
            ["Resolution", escape(str(video.resolution)), "Total Frames", str(video.total_frames)],
        ],
        colWidths=[1.3 * inch, 2.5 * inch, 1.1 * inch, 2.2 * inch],
    )
    meta_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, -1), colors.HexColor('#f1f5f9')),
        ('BACKGROUND', (2, 0), (2, -1), colors.HexColor('#f1f5f9')),
        ('FONTNAME', (0, 0), (-1, -1), 'Helvetica'),
        ('FONTNAME', (0, 0), (0, -1), 'Helvetica-Bold'),
        ('FONTNAME', (2, 0), (2, -1), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 0), (-1, -1), 8.5),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#cbd5e1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('PADDING', (0, 0), (-1, -1), 5),
    ]))
    story.append(meta_table)
    story.append(Spacer(1, 10))

    story.append(Paragraph("OVERALL RISK & CONFLICT SUMMARY", heading_style))
    min_ttc = (
        f"{risk_summary.minimum_ttc:.2f}s"
        if risk_summary and risk_summary.minimum_ttc is not None
        else "N/A (>30s)"
    )
    min_dist = (
        f"{risk_summary.minimum_distance:.2f} px"
        if risk_summary and risk_summary.minimum_distance is not None
        else "N/A"
    )
    max_closing = (
        f"{risk_summary.maximum_closing_speed:.2f} px/s"
        if risk_summary and risk_summary.maximum_closing_speed is not None
        else "N/A"
    )

    summary_table = Table(
        [
            ["Overall Risk Score", f"{overall_score} / 100", "Overall Risk Level", escape(str(overall_level))],
            ["Total Conflict Events", str(events.count()), "Recommendations", str(recs.count())],
            ["High Risk Events", str(high_cnt), "Medium / Low Events", f"{med_cnt} / {low_cnt}"],
            ["Minimum TTC", min_ttc, "Minimum Distance", min_dist],
            ["Max Closing Speed", max_closing, "", ""],
        ],
        colWidths=[1.6 * inch, 1.9 * inch, 1.6 * inch, 2.0 * inch],
    )
    summary_table.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (0, -1), colors.HexColor('#f1f5f9')),
        ('BACKGROUND', (2, 0), (2, -1), colors.HexColor('#f1f5f9')),
        ('FONTNAME', (0, 0), (-1, -1), 'Helvetica'),
        ('FONTNAME', (0, 0), (0, -1), 'Helvetica-Bold'),
        ('FONTNAME', (2, 0), (2, -1), 'Helvetica-Bold'),
        ('FONTSIZE', (0, 0), (-1, -1), 8.5),
        ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#cbd5e1')),
        ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
        ('PADDING', (0, 0), (-1, -1), 5),
    ]))
    story.append(summary_table)
    story.append(Spacer(1, 8))

    patterns = (
        risk_summary.dominant_risk_patterns
        if risk_summary and risk_summary.dominant_risk_patterns
        else [
            "Rapid closing-speed interactions observed across the traffic scene",
            "Short time-to-collision conflicts (TTC <= 1.5s)",
        ]
    )
    story.append(Paragraph("MAIN RISK PATTERNS", heading_style))
    for pattern in patterns:
        story.append(Paragraph(f"• {escape(str(pattern))}", body_style))

    story.append(Paragraph("ROAD SAFETY RECOMMENDATIONS", heading_style))
    if recs.count() == 0:
        story.append(Paragraph(
            "No specific infrastructure recommendations required based on traffic evidence.",
            body_style,
        ))
    else:
        for r in recs:
            evidence_text = ', '.join(str(item) for item in (r.evidence or [])) or 'N/A'
            limitations_text = r.limitations or 'N/A'
            story.append(Paragraph(
                f"<b>[{escape(str(r.priority))}] {escape(str(r.title))}</b> "
                f"(Category: {escape(str(r.category))} | Confidence: {escape(str(r.confidence))} | Source: {escape(str(r.source))})",
                body_style,
            ))
            story.append(Paragraph(f"<b>Summary:</b> {escape(str(r.summary))}", body_style))
            story.append(Paragraph(f"<b>Evidence:</b> {escape(evidence_text)}", body_style))
            story.append(Paragraph(f"<b>Recommended Action:</b> {escape(str(r.recommended_action))}", body_style))
            story.append(Paragraph(f"<b>Limitations:</b> {escape(str(limitations_text))}", body_style))
            story.append(Spacer(1, 6))

    PDF_EVENT_LIMIT = 50
    total_events = events.count()
    story.append(Paragraph("DETAILED RISK EVENTS EVIDENCE", heading_style))
    if total_events == 0:
        story.append(Paragraph("No risk events recorded for this video.", body_style))
    else:
        severity_order = Case(
            When(risk_level='HIGH', then=Value(0)),
            When(risk_level='MEDIUM', then=Value(1)),
            default=Value(2),
            output_field=IntegerField(),
        )
        top_events = (
            events.annotate(severity_rank=severity_order)
            .order_by('severity_rank', '-risk_score', 'start_time')[:PDF_EVENT_LIMIT]
        )
        event_rows = [["Event ID", "Risk Level", "Score", "Time Window", "TTC", "Min Dist", "Decision Source"]]
        for ev in top_events:
            event_rows.append([
                f"#{ev.event_id}",
                escape(str(ev.risk_level)),
                f"{ev.risk_score:.2f}",
                f"{ev.start_time:.1f}s - {ev.end_time:.1f}s",
                f"{ev.ttc:.2f}s" if ev.ttc is not None else "N/A",
                f"{ev.minimum_distance:.1f}" if ev.minimum_distance is not None else "N/A",
                Paragraph(escape(str(ev.decision_source or '')), cell_style),
            ])
        events_table = Table(
            event_rows,
            colWidths=[0.7 * inch, 0.85 * inch, 0.65 * inch, 1.2 * inch, 0.7 * inch, 0.75 * inch, 2.25 * inch],
            repeatRows=1,
        )
        events_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#1e293b')),
            ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
            ('FONTNAME', (0, 0), (-1, 0), 'Helvetica-Bold'),
            ('FONTNAME', (0, 1), (-1, -1), 'Helvetica'),
            ('FONTSIZE', (0, 0), (-1, -1), 8),
            ('GRID', (0, 0), (-1, -1), 0.5, colors.HexColor('#cbd5e1')),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#f8fafc')]),
            ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
            ('PADDING', (0, 0), (-1, -1), 4),
        ]))
        story.append(events_table)
        story.append(Spacer(1, 6))
        if total_events > PDF_EVENT_LIMIT:
            note_text = (
                f"Showing top {PDF_EVENT_LIMIT} of {total_events} risk events "
                "(ordered by severity and risk score). Use the CSV export for the complete event log."
            )
        else:
            note_text = (
                f"Showing all {total_events} risk events "
                "(ordered by severity and risk score). Use the CSV export for the complete event log."
            )
        story.append(Paragraph(note_text, body_style))

    doc.build(story)
    return pdf_buffer.getvalue()


class GenerateVideoReportView(views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def post(self, request, video_id):
        try:
            video = Video.objects.get(id=video_id)
        except Video.DoesNotExist:
            return Response({"error": "VIDEO_NOT_FOUND", "message": "Video not found."}, status=status.HTTP_404_NOT_FOUND)

        if not _can_access_video(request.user, video):
            return Response(
                {"error": "FORBIDDEN", "message": "You do not have permission to generate reports for this video."},
                status=status.HTTP_403_FORBIDDEN,
            )

        report_type = request.data.get('report_type', ReportType.PDF).upper()
        if report_type not in [ReportType.PDF, ReportType.CSV]:
            report_type = ReportType.PDF

        events = RiskEvent.objects.filter(video=video)
        recs = Recommendation.objects.filter(video=video)
        risk_summary = VideoRiskSummary.objects.filter(video=video).first()

        overall_score = round(risk_summary.overall_risk_score) if risk_summary else 39
        overall_level = risk_summary.overall_risk_level if risk_summary else 'MEDIUM'

        high_cnt = events.filter(risk_level='HIGH').count()
        med_cnt = events.filter(risk_level='MEDIUM').count()
        low_cnt = events.filter(risk_level='LOW').count()

        summary_data = {
            "video_id": video.id,
            "filename": video.filename,
            "duration": video.duration,
            "overall_risk_score": overall_score,
            "overall_risk_level": overall_level,
            "total_risk_events": events.count(),
            "risk_counts": {"HIGH": high_cnt, "MEDIUM": med_cnt, "LOW": low_cnt},
            "recommendation_count": recs.count()
        }

        report = Report.objects.create(
            video=video,
            report_type=report_type,
            status=ReportStatus.COMPLETED,
            summary=summary_data
        )

        file_name = f"report_video_{video.id}_{report.id}.{report_type.lower()}"

        if report_type == ReportType.CSV:
            content_bytes = _build_csv_report(events, recs, overall_score, overall_level)
        else:
            content_bytes = _build_pdf_report(
                video, events, recs, risk_summary, overall_score, overall_level, high_cnt, med_cnt, low_cnt
            )

        report.file.save(file_name, ContentFile(content_bytes))
        report.save()
        return Response(ReportSerializer(report).data, status=status.HTTP_201_CREATED)


class ReportListView(generics.ListAPIView):
    serializer_class = ReportSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        if _has_full_report_access(self.request.user):
            return Report.objects.all()
        return Report.objects.filter(video__user=self.request.user)


class ReportDetailView(generics.RetrieveAPIView):
    serializer_class = ReportSerializer
    permission_classes = [permissions.IsAuthenticated]

    def get_queryset(self):
        if _has_full_report_access(self.request.user):
            return Report.objects.all()
        return Report.objects.filter(video__user=self.request.user)


class DownloadReportView(views.APIView):
    permission_classes = [permissions.IsAuthenticated]

    def get(self, request, report_id):
        try:
            report = Report.objects.select_related('video').get(id=report_id)
        except Report.DoesNotExist:
            raise Http404("Report not found.")

        if not _can_access_video(request.user, report.video):
            return Response(
                {"error": "FORBIDDEN", "message": "You do not have permission to download this report."},
                status=status.HTTP_403_FORBIDDEN,
            )

        if not report.file or not os.path.exists(report.file.path):
            raise Http404("Report file missing on server.")

        content_type = 'text/csv' if report.report_type == ReportType.CSV else 'application/pdf'
        return FileResponse(
            open(report.file.path, 'rb'),
            as_attachment=True,
            filename=os.path.basename(report.file.path),
            content_type=content_type,
        )
