import 'package:flutter/foundation.dart' show kIsWeb;
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart' as gm;
import 'package:url_launcher/url_launcher.dart';
import '../models/models.dart';
import '../providers/providers.dart';
import '../widgets/common.dart';

Color _riskColor(String level) => switch (level) {
      'low' => const Color(0xFF087F73),
      'moderate' => const Color(0xFFB7791F),
      'high' => const Color(0xFFC53030),
      _ => const Color(0xFF6B7788),
    };

gm.LatLng _ll(GeoPoint p) => gm.LatLng(p.lat, p.lng);

class MapScreen extends ConsumerWidget {
  const MapScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final route = ref.watch(selectedRouteProvider);
    final havens = ref.watch(havensProvider).valueOrNull ?? const <SafeHaven>[];
    final currentLocation = route == null
        ? ref.watch(currentLocationProvider).valueOrNull
        : null;
    final center = route != null && route.path.isNotEmpty
        ? route.path.first
        : currentLocation;
    if (center == null) {
      return PageScaffold(
        title: 'Map',
        child: const EmptyView(
          icon: Icons.location_off_outlined,
          title: 'Location unavailable',
          message: 'Enable location services or select a route to view the map.',
        ),
      );
    }
    final markers = <gm.Marker>{
      for (final h in havens)
        gm.Marker(
          markerId: gm.MarkerId('${h.type}-${h.name}'), position: _ll(h.location),
          infoWindow: gm.InfoWindow(title: h.name, snippet: h.isDemo ? 'Demo place' : h.type),
          icon: gm.BitmapDescriptor.defaultMarkerWithHue(h.type == 'hospital' ? gm.BitmapDescriptor.hueRed : gm.BitmapDescriptor.hueAzure),
        ),
    };
    final lines = <gm.Polyline>{
      if (route != null && route.path.length > 1)
        gm.Polyline(polylineId: gm.PolylineId(route.id), points: route.path.map(_ll).toList(), width: 6, color: _riskColor(route.riskLevel)),
    };
    return Scaffold(
      body: Stack(children: [
        if (kIsWeb)
          _WebMapFallback(center: center, havens: havens, route: route)
        else
          gm.GoogleMap(
            initialCameraPosition: gm.CameraPosition(target: _ll(center), zoom: 13),
            markers: markers, polylines: lines, zoomControlsEnabled: false, myLocationButtonEnabled: false, mapToolbarEnabled: false,
          ),
        SafeArea(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(children: [
              GestureDetector(
                onTap: () => context.push('/search'),
                child: const GlassCard(child: Row(children: [Icon(Icons.search), SizedBox(width: 10), Expanded(child: Text('Plan a safer journey', style: TextStyle(fontWeight: FontWeight.w600)))])),
              ),
              const SizedBox(height: 8),
              const DemoBanner(),
              const Spacer(),
              if (route != null)
                GlassCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${route.label} route', style: const TextStyle(fontWeight: FontWeight.w800)),
                    const SizedBox(height: 8),
                    Wrap(spacing: 8, runSpacing: 8, children: [RiskBadge(route.riskLevel), ConfidenceBadge(route.confidenceLevel)]),
                  ]),
                ),
              const SizedBox(height: 70),
            ]),
          ),
        ),
      ]),
    );
  }
}

class _WebMapFallback extends StatelessWidget {
  final GeoPoint center;
  final List<SafeHaven> havens;
  final RouteOption? route;
  const _WebMapFallback({required this.center, required this.havens, this.route});

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Container(
      color: cs.surfaceContainerLowest,
      padding: const EdgeInsets.fromLTRB(16, 96, 16, 96),
      child: ListView(children: [
        RsCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            const Row(children: [
              Icon(Icons.map_outlined),
              SizedBox(width: 8),
              Expanded(child: Text('OpenStreetMap Web Preview', style: TextStyle(fontWeight: FontWeight.w800, fontSize: 16))),
            ]),
            const SizedBox(height: 6),
            Text((route?.path.length ?? 0) > 1
                ? 'Showing ${havens.length} Safe Havens along your selected route.'
                : 'Showing ${havens.length} Safe Havens near (${center.lat.toStringAsFixed(4)}, ${center.lng.toStringAsFixed(4)}).'),
            const SizedBox(height: 12),
            Wrap(spacing: 8, runSpacing: 8, children: [
              FilledButton.icon(
                onPressed: () => context.push('/havens'),
                icon: const Icon(Icons.local_hospital_outlined),
                label: const Text('Open Safe Havens'),
              ),
              OutlinedButton.icon(
                onPressed: () => launchUrl(
                  Uri.parse('https://www.openstreetmap.org/?mlat=${center.lat}&mlon=${center.lng}#map=14/${center.lat}/${center.lng}'),
                  mode: LaunchMode.externalApplication,
                ),
                icon: const Icon(Icons.open_in_new),
                label: const Text('Open in OpenStreetMap'),
              ),
            ]),
          ]),
        ),
        for (final h in havens.take(10))
          RsCard(
            onTap: () => context.push('/havens'),
            child: Row(children: [
              Icon(h.type == 'hospital' ? Icons.local_hospital_outlined : h.type == 'police' ? Icons.local_police_outlined : Icons.account_balance_outlined),
              const SizedBox(width: 10),
              Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(h.name, style: const TextStyle(fontWeight: FontWeight.w700)),
                Text('${h.type} • ${h.distanceM.round()} m away'),
              ])),
              const Icon(Icons.chevron_right),
            ]),
          ),
      ]),
    );
  }
}
