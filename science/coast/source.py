"""Build a finite Okada fault for a regional Lombok scenario."""
from __future__ import annotations

import math
from typing import Any

import numpy as np
from clawpack.geoclaw.dtopotools import SubFault


MU_PA = 64e9
_LIMITS = {
    "longitude": [114.0, 121.0],
    "latitude": [-13.0, -7.0],
    "magnitude": [6.0, 9.3],
    "lengthKm": [10.0, 500.0],
    "widthKm": [5.0, 200.0],
    "topDepthKm": [0.5, 80.0],
    "strikeDeg": [0.0, 360.0],
    "dipDeg": [5.0, 90.0],
    "rakeDeg": [-180.0, 180.0],
    "slipM": [0.01, 50.0],
}
_COMMON = {
    "longitude", "latitude", "lengthKm", "widthKm", "topDepthKm",
    "strikeDeg", "dipDeg", "rakeDeg", "mode",
}


def _number(request: dict[str, Any], name: str, required: bool = True) -> float | None:
    if name not in request:
        if required:
            raise ValueError(f"Parametro obbligatorio mancante: {name}")
        return None
    value = request[name]
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"Il parametro {name} deve essere un numero finito")
    value = float(value)
    if not math.isfinite(value):
        raise ValueError(f"Il parametro {name} deve essere un numero finito")
    low, high = _LIMITS[name]
    if not low <= value <= high:
        raise ValueError(f"Il parametro {name} deve essere tra {low:g} e {high:g}")
    return value


def make_source(request: dict) -> tuple[SubFault, dict]:
    """Validate request, return a GeoClaw SubFault and its manifest source object.

    Longitude/latitude are the conventional epicenter and horizontal centroid of
    the rectangular plane. ``topDepthKm`` locates its upper edge; the center
    depth is derived from width and dip. The fault polygon is GeoClaw's actual
    horizontal projection of the plane.
    """
    if not isinstance(request, dict):
        raise ValueError("La richiesta deve essere un oggetto JSON")
    mode = request.get("mode")
    if mode not in ("magnitude", "slip"):
        raise ValueError("mode deve essere 'magnitude' oppure 'slip'")
    allowed = _COMMON | {"magnitude", "slipM"}
    extras = set(request) - allowed
    if extras:
        raise ValueError("Campi non riconosciuti: " + ", ".join(sorted(map(str, extras))))
    required = _COMMON | ({"magnitude"} if mode == "magnitude" else {"slipM"})
    missing = required - set(request)
    if missing:
        raise ValueError("Campi obbligatori mancanti: " + ", ".join(sorted(missing)))

    values = {name: _number(request, name) for name in _COMMON - {"mode"}}
    magnitude_input = _number(request, "magnitude", required=(mode == "magnitude"))
    slip_input = _number(request, "slipM", required=(mode == "slip"))
    length_m = values["lengthKm"] * 1000
    width_m = values["widthKm"] * 1000
    if mode == "magnitude":
        moment_nm = 10 ** (1.5 * magnitude_input + 9.1)
        slip_m = moment_nm / (MU_PA * length_m * width_m)
        if slip_m > _LIMITS["slipM"][1]:
            raise ValueError("Lo slip calcolato supera il limite massimo di 50 m")
    else:
        slip_m = slip_input
        moment_nm = MU_PA * length_m * width_m * slip_m
    magnitude = (math.log10(moment_nm) - 9.1) / 1.5

    requested_dip_deg = values["dipDeg"]
    # GeoClaw's strike-slip term divides by cos(dip). Keep exactly vertical
    # input close to vertical while avoiding the singular expression.
    dip_deg = min(requested_dip_deg, 89.999)
    top_depth_m = values["topDepthKm"] * 1000
    center_depth_m = top_depth_m + 0.5 * width_m * math.sin(math.radians(dip_deg))
    fault = SubFault()
    fault.longitude = values["longitude"]
    fault.latitude = values["latitude"]
    fault.length = length_m
    fault.width = width_m
    fault.strike = values["strikeDeg"]
    fault.dip = dip_deg
    fault.rake = values["rakeDeg"]
    fault.depth = center_depth_m
    fault.slip = slip_m
    fault.mu = MU_PA
    fault.coordinate_specification = "centroid"
    corners = np.asarray(fault.corners, dtype=float)
    corner_lonlatdepth = corners.tolist()
    source = {
        "kind": "parametric-okada-fault",
        "epicenter": [values["longitude"], values["latitude"]],
        "faultPolygon": corners[:, :2].tolist(),
        "fault": {
            "strikeDeg": float(fault.strike),
            "dipDeg": float(fault.dip),
            "requestedDipDeg": float(requested_dip_deg),
            "rakeDeg": float(fault.rake),
            "lengthKm": float(fault.length / 1000),
            "widthKm": float(fault.width / 1000),
            "slipM": float(fault.slip),
            "topDepthKm": float(top_depth_m / 1000),
            "bottomDepthKm": float(max(corners[:, 2]) / 1000),
            "cornersLonLatDepthM": corner_lonlatdepth,
            "centroidLonLatDepthM": [float(fault.longitude), float(fault.latitude), float(fault.depth)],
            "geometryReference": "Centro del piano proiettato in superficie, profondità riferita al bordo superiore",
            "rigidityGPa": 64.0,
            "momentNm": float(moment_nm),
            "momentMagnitude": float(magnitude),
            "mode": mode,
            "requestedMagnitude": magnitude_input,
            "requestedSlipM": slip_input,
        },
        "limits": {key: list(bounds) for key, bounds in _LIMITS.items()},
        "initialCondition": "Deformazione verticale Okada istantanea, velocità iniziale nulla, fondale fisso.",
    }
    return fault, source
