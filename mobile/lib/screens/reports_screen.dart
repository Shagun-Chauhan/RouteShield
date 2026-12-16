import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import '../core/theme.dart';
import '../models/models.dart';
import '../providers/providers.dart';
import '../services/location_service.dart';
import '../widgets/common.dart';

const Map<String, String> _categories = {
  'poor_lighting': 'Poor Street Lighting',
  'road_obstruction': 'Road Obstruction',
  'road_damage': 'Road Damage / Potholes',
  'suspicious_activity': 'Suspicious Activity',
  'unsafe_area': 'Unsafe Area',
  'accident_hazard': 'Accident / Emergency Hazard',
  'other': 'Other',
};

// Aliases for compatibility
const Map<String, String> _categoryAliases = {
  'lighting': 'poor_lighting',
  'obstruction': 'road_obstruction',
  'hazard': 'accident_hazard',
  'potholes': 'road_damage',
  'pothole': 'road_damage',
};

String _categoryLabel(String raw) {
  final canonical = _categoryAliases[raw] ?? raw;
  return _categories[canonical] ?? raw;
}

IconData _categoryIcon(String raw) {
  final canonical = _categoryAliases[raw] ?? raw;
  return switch (canonical) {
    'poor_lighting' => Icons.lightbulb_outline,
    'road_obstruction' => Icons.traffic_outlined,
    'road_damage' => Icons.warning_amber_rounded,
    'suspicious_activity' => Icons.visibility_outlined,
    'unsafe_area' => Icons.security_outlined,
    'accident_hazard' => Icons.car_crash_outlined,
    _ => Icons.report_problem_outlined,
  };
}

class ReportsScreen extends ConsumerWidget {
  const ReportsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final asyncReports = ref.watch(reportsProvider);
    final selectedCategory = ref.watch(reportCategoryFilterProvider);
    final selectedStatus = ref.watch(reportStatusFilterProvider);
    final auth = ref.watch(authProvider);
    final fmt = DateFormat('d MMM yyyy, HH:mm');

    return Scaffold(
      appBar: AppBar(
        title: const Text('Community Reports'),
        actions: [
          IconButton(
            tooltip: 'Refresh reports',
            icon: const Icon(Icons.refresh),
            onPressed: () => ref.invalidate(reportsProvider),
          ),
        ],
      ),
      floatingActionButton: Padding(
        padding: const EdgeInsets.only(bottom: 72),
        child: FloatingActionButton.extended(
          onPressed: () async {
            await context.push('/report/new');
            ref.invalidate(reportsProvider);
          },
          icon: const Icon(Icons.add_comment_outlined),
          label: const Text('Report Hazard'),
        ),
      ),
      body: SafeArea(
        child: Column(
          children: [
            // Filter Bar
            Container(
              color: Theme.of(context).cardColor,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Status Filter Chips
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        const Text('Status: ', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold)),
                        const SizedBox(width: 4),
                        for (final s in const ['all', 'pending', 'verified', 'rejected', 'expired'])
                          Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: FilterChip(
                              label: Text(
                                s == 'all' ? 'All Status' : s[0].toUpperCase() + s.substring(1),
                                style: const TextStyle(fontSize: 12),
                              ),
                              selected: selectedStatus == s,
                              visualDensity: VisualDensity.compact,
                              onSelected: (_) {
                                ref.read(reportStatusFilterProvider.notifier).state = s;
                              },
                            ),
                          ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 6),
                  // Category Filter Chips
                  SingleChildScrollView(
                    scrollDirection: Axis.horizontal,
                    child: Row(
                      children: [
                        const Text('Category: ', style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.bold)),
                        const SizedBox(width: 4),
                        Padding(
                          padding: const EdgeInsets.only(right: 6),
                          child: FilterChip(
                            label: const Text('All Categories', style: TextStyle(fontSize: 12)),
                            selected: selectedCategory == 'all',
                            visualDensity: VisualDensity.compact,
                            onSelected: (_) {
                              ref.read(reportCategoryFilterProvider.notifier).state = 'all';
                            },
                          ),
                        ),
                        for (final entry in _categories.entries)
                          Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: FilterChip(
                              label: Text(entry.value, style: const TextStyle(fontSize: 12)),
                              selected: selectedCategory == entry.key,
                              visualDensity: VisualDensity.compact,
                              onSelected: (_) {
                                ref.read(reportCategoryFilterProvider.notifier).state = entry.key;
                              },
                            ),
                          ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            const Divider(height: 1),

            // Report List with RefreshIndicator
            Expanded(
              child: asyncReports.when(
                loading: () => const LoadingView(),
                error: (e, _) => ErrorView(
                  e,
                  onRetry: () => ref.invalidate(reportsProvider),
                ),
                data: (list) => RefreshIndicator(
                  onRefresh: () async => ref.refresh(reportsProvider.future),
                  child: ListView(
                    padding: pagePadding,
                    physics: const AlwaysScrollableScrollPhysics(),
                    children: [
                      const DemoBanner(),
                      RsCard(
                        child: Row(
                          children: [
                            const Icon(Icons.info_outline, size: 20, color: RS.teal),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                auth.isAdmin
                                    ? 'Admin Mode Active: You can verify genuine community hazards or reject invalid reports.'
                                    : 'Reports are reviewed before affecting route safety assessments and expire after 14 days.',
                                style: const TextStyle(fontSize: 13, height: 1.3),
                              ),
                            ),
                          ],
                        ),
                      ),
                      if (list.isEmpty)
                        const EmptyView(
                          icon: Icons.campaign_outlined,
                          title: 'No reports found',
                          message: 'No community reports match the selected filters. Submit a report to help others stay safe.',
                        ),
                      for (final SafetyReport r in list)
                        _ReportCard(
                          report: r,
                          fmt: fmt,
                          isAdmin: auth.isAdmin,
                          onVerify: () async {
                            try {
                              await ref.read(repositoryProvider).verifyReport(r.id);
                              ref.invalidate(reportsProvider);
                              if (context.mounted) snack(context, 'Report verified successfully');
                            } catch (err) {
                              if (context.mounted) snack(context, 'Verification failed: $err');
                            }
                          },
                          onReject: () async {
                            final reason = await _promptRejectReason(context);
                            if (reason == null) return;
                            try {
                              await ref.read(repositoryProvider).rejectReport(r.id, reason.isNotEmpty ? reason : null);
                              ref.invalidate(reportsProvider);
                              if (context.mounted) snack(context, 'Report rejected');
                            } catch (err) {
                              if (context.mounted) snack(context, 'Rejection failed: $err');
                            }
                          },
                        ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Future<String?> _promptRejectReason(BuildContext context) async {
    final controller = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Reject Report'),
        content: TextField(
          controller: controller,
          decoration: const InputDecoration(
            labelText: 'Reason for rejection (optional)',
            hintText: 'e.g. Inappropriate content, already resolved, duplicate',
          ),
          maxLength: 150,
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, null), child: const Text('Cancel')),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, controller.text.trim()),
            style: FilledButton.styleFrom(backgroundColor: RS.redText),
            child: const Text('Reject'),
          ),
        ],
      ),
    );
  }
}

class _ReportCard extends StatelessWidget {
  final SafetyReport report;
  final DateFormat fmt;
  final bool isAdmin;
  final VoidCallback onVerify;
  final VoidCallback onReject;

  const _ReportCard({
    required this.report,
    required this.fmt,
    required this.isAdmin,
    required this.onVerify,
    required this.onReject,
  });

  @override
  Widget build(BuildContext context) {
    final isPending = report.status == 'pending';

    return RsCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(_categoryIcon(report.category), size: 22, color: RS.teal),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  report.categoryLabel ?? _categoryLabel(report.category),
                  style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                ),
              ),
              _StatusChip(report.status),
            ],
          ),
          const SizedBox(height: 8),
          Text(report.description, style: const TextStyle(fontSize: 14.5, height: 1.35)),
          const SizedBox(height: 10),
          Row(
            children: [
              Icon(
                report.approximateLocation ? Icons.grid_view : Icons.location_on_outlined,
                size: 14,
                color: Theme.of(context).colorScheme.outline,
              ),
              const SizedBox(width: 4),
              Expanded(
                child: Text(
                  report.latitude != null
                      ? '${report.approximateLocation ? "Approximate Area" : "Exact Location"}: ${report.latitude!.toStringAsFixed(3)}, ${report.longitude!.toStringAsFixed(3)}'
                      : 'Location not provided (Permission denied)',
                  style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.outline),
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            'Reported: ${fmt.format(report.createdAt)} • Expires: ${fmt.format(report.expiresAt)}',
            style: TextStyle(fontSize: 12, color: Theme.of(context).colorScheme.outline),
          ),
          if (report.rejectionReason != null && report.rejectionReason!.isNotEmpty) ...[
            const SizedBox(height: 6),
            Container(
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(
                color: RS.red.withOpacity(0.4),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Row(
                children: [
                  const Icon(Icons.info_outline, size: 14, color: RS.redText),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      'Rejection reason: ${report.rejectionReason}',
                      style: const TextStyle(fontSize: 12, color: RS.redText),
                    ),
                  ),
                ],
              ),
            ),
          ],
          if (isAdmin && isPending) ...[
            const Divider(height: 18),
            Row(
              mainAxisAlignment: MainAxisAlignment.end,
              children: [
                OutlinedButton.icon(
                  onPressed: onReject,
                  icon: const Icon(Icons.close, size: 16, color: RS.redText),
                  label: const Text('Reject', style: TextStyle(color: RS.redText)),
                  style: OutlinedButton.styleFrom(
                    side: const BorderSide(color: RS.redText),
                    visualDensity: VisualDensity.compact,
                  ),
                ),
                const SizedBox(width: 10),
                FilledButton.icon(
                  onPressed: onVerify,
                  icon: const Icon(Icons.check, size: 16),
                  label: const Text('Verify'),
                  style: FilledButton.styleFrom(
                    backgroundColor: const Color(0xFF065F56),
                    visualDensity: VisualDensity.compact,
                  ),
                ),
              ],
            ),
          ],
        ],
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  final String status;
  const _StatusChip(this.status);

  @override
  Widget build(BuildContext context) {
    final (IconData i, String t, Color bg, Color fg) = switch (status.toLowerCase()) {
      'verified' => (Icons.verified_outlined, 'Verified', const Color(0xFFDDF3F0), const Color(0xFF065F56)),
      'rejected' => (Icons.block, 'Rejected', RS.red, RS.redText),
      'expired' => (Icons.hourglass_disabled_outlined, 'Expired', const Color(0xFFEAEFF5), const Color(0xFF3D4B5C)),
      _ => (Icons.hourglass_top, 'Pending Review', RS.amber, RS.amberText),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(16)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(i, size: 13, color: fg),
          const SizedBox(width: 4),
          Text(t, style: TextStyle(color: fg, fontSize: 11.5, fontWeight: FontWeight.w700)),
        ],
      ),
    );
  }
}

class NewReportScreen extends ConsumerStatefulWidget {
  const NewReportScreen({super.key});

  @override
  ConsumerState<NewReportScreen> createState() => _NewReportState();
}

class _NewReportState extends ConsumerState<NewReportScreen> {
  final _key = GlobalKey<FormState>();
  final _desc = TextEditingController();
  String _cat = 'poor_lighting';
  bool _approx = true, _busy = false;

  Future<void> _submit() async {
    if (!_key.currentState!.validate()) return;
    setState(() => _busy = true);

    try {
      // 1. Request location permission and obtain coordinates
      var at = await LocationService.current();

      // 2. If approximate location is enabled, snap to ~500m grid for privacy
      if (at != null && _approx) {
        double snap(double v) => (v / 0.005).round() * 0.005; // ~500 m grid
        at = GeoPoint(snap(at.lat), snap(at.lng));
      }

      // 3. Submit report to backend API
      await ref.read(repositoryProvider).submitReport(_cat, _desc.text.trim(), _approx, at);

      if (!mounted) return;
      ref.invalidate(reportsProvider);

      final msg = at == null
          ? 'Submitted without location (permission denied or unavailable). It will be reviewed by moderation.'
          : 'Report submitted for review. Thank you for making routes safer!';
      snack(context, msg);
      context.pop();
    } catch (e) {
      if (mounted) {
        setState(() => _busy = false);
        snack(context, '$e');
      }
    }
  }

  @override
  void dispose() {
    _desc.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => PageScaffold(
        title: 'Submit Safety Report',
        child: Form(
          key: _key,
          child: ListView(
            padding: pagePadding,
            children: [
              DropdownButtonFormField<String>(
                value: _cat,
                decoration: const InputDecoration(
                  labelText: 'Hazard Category',
                  prefixIcon: Icon(Icons.category_outlined),
                ),
                items: [
                  for (final e in _categories.entries)
                    DropdownMenuItem(
                      value: e.key,
                      child: Row(
                        children: [
                          Icon(_categoryIcon(e.key), size: 18, color: RS.teal),
                          const SizedBox(width: 8),
                          Text(e.value),
                        ],
                      ),
                    ),
                ],
                onChanged: (v) => setState(() => _cat = v ?? _cat),
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: _desc,
                maxLines: 4,
                maxLength: 300,
                decoration: const InputDecoration(
                  labelText: 'What safety issue did you see?',
                  hintText: 'Describe the hazard with at least 10 characters (e.g. broken street lamp, open manhole, waterlogging)...',
                  alignLabelWithHint: true,
                  prefixIcon: Padding(
                    padding: EdgeInsets.only(bottom: 56),
                    child: Icon(Icons.description_outlined),
                  ),
                ),
                validator: (v) {
                  if (v == null || v.trim().isEmpty) return 'Description cannot be empty';
                  if (v.trim().length < 10) return 'Please provide at least 10 characters of detail';
                  if (v.trim().length > 300) return 'Maximum description length: 300 characters';
                  return null;
                },
              ),
              const SizedBox(height: 6),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _approx,
                onChanged: (v) => setState(() => _approx = v),
                title: const Text('Approximate Location (Privacy Guard)'),
                subtitle: const Text('Rounds coordinates to an area of ~500 m to preserve your exact location privacy.'),
              ),
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: Theme.of(context).cardColor,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: Theme.of(context).dividerColor),
                ),
                child: const Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Community Guidelines & Notice:',
                      style: TextStyle(fontWeight: FontWeight.bold, fontSize: 13),
                    ),
                    SizedBox(height: 4),
                    Text(
                      '• Reports start as Pending and are reviewed by moderation.\n'
                      '• Only verified reports influence route safety calculations.\n'
                      '• Reports automatically expire after 14 days.\n'
                      '• If location permission is denied, your report can still be submitted without coordinates.\n'
                      '• Please do not include private personal details about other people.',
                      style: TextStyle(fontSize: 12, height: 1.4),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 24),
              FilledButton(
                onPressed: _busy ? null : _submit,
                child: _busy
                    ? const SizedBox(height: 22, width: 22, child: CircularProgressIndicator(strokeWidth: 2.5))
                    : const Text('Submit Safety Report'),
              ),
            ],
          ),
        ),
      );
}
