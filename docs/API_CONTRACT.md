# API contract the Flutter app expects (backend must implement)
Base: /api. Auth: `Authorization: Bearer <jwt>`. Errors: `{ "error": "message" }`.

| Method & path | Body / query | Response |
|---|---|---|
| POST /auth/register | name,email,password | { token, user:{name,email} } |
| POST /auth/login | email,password | { token, user:{name,email} } |
| GET /routes | origin=lat,lng & destination=text | { routes:[RouteOption] } |
| GET/POST /contacts, DELETE /contacts/:id | name,phone,consentToShare | { contacts:[...] } |
| POST /journeys | destination,routeId,expectedArrival,checkInMinutes,contactIds | { journey } |
| GET /journeys | | { journeys:[...] } |
| POST /journeys/:id/check-in, /complete, /cancel | | {} |
| GET/POST /reports | category,description,approximateLocation,location | { reports:[...] } |
| GET /notifications | | { notifications:[...] } |
| GET /places/safe-havens | lat,lng | { places:[{name,type,location:{lat,lng},distanceM,openNow?,hours?}] } |
| POST /places/safe-havens/route | path: 1-200 [{lat,lng}] points, radiusM?: 100-10000 (default 1500) | { places:[{name,type,location:{lat,lng},distanceM,openNow?,hours?}] } |

Safe Haven lookups use the supplied coordinates and OpenStreetMap data; they are not restricted to a city. For route lookups, `distanceM` is distance from the route path (not from the user's current location). Invalid coordinates, paths, or radii return HTTP 400 with `{ "error": "message" }`.

RouteOption: id,label,durationMin,extraMin,distanceKm,riskLevel(low|moderate|high|unknown),confidenceLevel(low|medium|high),recommended,explanation,path:[{lat,lng}],segments:[SegmentAssessment].
SegmentAssessment = output of backend/src/services/safetyEngine.ts plus id,name.
