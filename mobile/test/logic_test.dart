import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:routeshield/core/api_client.dart';
import 'package:routeshield/models/models.dart';
import 'package:routeshield/providers/providers.dart';
import 'package:routeshield/services/deviation_detector.dart';
import 'package:routeshield/services/safety_plan.dart';

class _FakeApiClient extends ApiClient {
  _FakeApiClient({this.getResponse, this.postResponse, this.getError});

  final dynamic getResponse;
  final dynamic postResponse;
  final Object? getError;
  String? getPath;
  Map<String, String>? queryParameters;
  String? postPath;
  Map<String, dynamic>? postBody;

  @override
  Future<dynamic> get(String path, [Map<String, String>? query]) async {
    getPath = path;
    queryParameters = query;
    if (getError != null) throw getError!;
    return getResponse;
  }

  @override
  Future<dynamic> post(String path, Map<String, dynamic> body) async {
    postPath = path;
    postBody = body;
    return postResponse;
  }
}

void main() {
  const path = [GeoPoint(18.5286, 73.8744), GeoPoint(18.5204, 73.8600), GeoPoint(18.5120, 73.8480)];

  test('point on route is ~0 m from path', () {
    expect(distanceToPathMeters(path[1], path), lessThan(1));
  });

  test('single drifting fix does not trigger deviation', () {
    final d = DeviationDetector();
    const far = GeoPoint(18.5400, 73.9000);
    expect(d.update(far, 10, path), isFalse);
  });

  test('three consecutive accurate far fixes trigger deviation', () {
    final d = DeviationDetector();
    const far = GeoPoint(18.5400, 73.9000);
    d.update(far, 10, path);
    d.update(far, 10, path);
    expect(d.update(far, 10, path), isTrue);
  });

  test('poor-accuracy fixes are ignored and returning to route resets', () {
    final d = DeviationDetector();
    const far = GeoPoint(18.5400, 73.9000);
    d.update(far, 10, path);
    d.update(far, 200, path); // ignored
    d.update(path[1], 10, path); // reset
    d.update(far, 10, path);
    expect(d.update(far, 10, path), isFalse);
  });

  test('missed check-in plan says it is not an emergency and mentions 112', () {
    final steps = compilePlan(Situation.missedCheckIn, hasContacts: true);
    final text = steps.map((s) => '${s.title} ${s.detail}').join(' ');
    expect(text, contains('not treated as proof of an emergency'));
    expect(text, contains('112'));
  });

  test('plan asks to add a contact when none exist', () {
    final steps = compilePlan(Situation.lowBattery, hasContacts: false, batteryPct: 9);
    expect(steps.any((s) => s.title == 'Add a trusted contact'), isTrue);
  });

  test('nearby Safe Havens use the live response even in demo app mode', () async {
    final api = _FakeApiClient(
      getResponse: {
        'places': [
          {
            'name': 'Real Hospital',
            'type': 'hospital',
            'location': {'lat': 40.713, 'lng': -74.0055},
            'distanceM': 18,
            'openNow': true,
          },
        ],
      },
    )..token = 'demo';
    final container = ProviderContainer(
      overrides: [apiClientProvider.overrideWithValue(api)],
    );
    addTearDown(container.dispose);

    final havens = await container
        .read(repositoryProvider)
        .safeHavens(const GeoPoint(40.7128, -74.0060));

    expect(api.getPath, '/places/safe-havens');
    expect(api.queryParameters, {'lat': '40.7128', 'lng': '-74.006'});
    expect(havens, hasLength(1));
    expect(havens.single.name, 'Real Hospital');
    expect(havens.single.isDemo, isFalse);
  });

  test('selected route Safe Havens use live results, not demo places', () async {
    final api = _FakeApiClient(
      postResponse: {
        'places': [
          {
            'name': 'Real Police Station',
            'type': 'police',
            'location': {'lat': 40.713, 'lng': -74.0055},
            'distanceM': 18,
          },
        ],
      },
    )..token = 'demo';
    final container = ProviderContainer(
      overrides: [apiClientProvider.overrideWithValue(api)],
    );
    addTearDown(container.dispose);
    const route = RouteOption(
      id: 'route-1',
      label: 'Balanced',
      riskLevel: 'unknown',
      confidenceLevel: 'low',
      explanation: 'Sample route',
      durationMin: 20,
      extraMin: 0,
      distanceKm: 5,
      path: [GeoPoint(40.7128, -74.0060), GeoPoint(40.7200, -73.9900)],
    );

    container.read(selectedRouteProvider.notifier).state = route;
    final havens = await container.read(havensProvider.future);

    expect(api.postPath, '/places/safe-havens/route');
    expect(api.postBody, {
      'path': route.path.map((point) => point.toJson()).toList(),
      'radiusM': 1500,
    });
    expect(havens, hasLength(1));
    expect(havens.single.name, 'Real Police Station');
    expect(havens.single.isDemo, isFalse);
  });

  test('Safe Haven provider failures are shown instead of replaced by samples', () async {
    final api = _FakeApiClient(getError: NetworkException());
    final container = ProviderContainer(
      overrides: [apiClientProvider.overrideWithValue(api)],
    );
    addTearDown(container.dispose);

    await expectLater(
      container.read(repositoryProvider).safeHavens(const GeoPoint(40.7128, -74.0060)),
      throwsA(isA<NetworkException>()),
    );
    expect(container.read(demoActiveProvider), isFalse);
  });

  test('demo routes start at the requested origin instead of a fixed city', () async {
    final api = ApiClient()..token = 'demo';
    final container = ProviderContainer(
      overrides: [apiClientProvider.overrideWithValue(api)],
    );
    addTearDown(container.dispose);
    const origin = GeoPoint(40.7128, -74.0060);

    final routes = await container
        .read(repositoryProvider)
        .fetchRoutes(origin, 'Sample destination');

    expect(routes, hasLength(3));
    expect(routes.every((route) => route.isDemo), isTrue);
    expect(routes.every((route) => route.path.first == origin), isTrue);
    expect(routes.every((route) => route.path.last == routes.first.path.last), isTrue);
  });
}
