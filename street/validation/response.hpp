#pragma once

#include <algorithm>
#include <cmath>

// Include after the hydraulic grid and q. This advances the response defined
// in src/structures/response.ts from the archived quarter-second samples.
namespace failure {

inline constexpr int site_count = 25;
inline double onset[site_count] = {
    -1., -1., -1., -1., -1.,
    -1., -1., -1., -1., -1.,
    -1., -1., -1., -1., -1.,
    -1., -1., -1., -1., -1.,
    -1., -1., -1., -1., -1.,
};

namespace detail {

static_assert(W == 513 && H == 457 && dx == .5, "Structural sampling requires the shipped mesh");

inline constexpr int variants[site_count] = {
    1, 4, 0, 3, 2, 1, 3, 0, 4, 2, 3, 1, 4, 0, 2, 3, 0, 1, 4, 2, 3, 0, 4, 1, 2,
};

struct Design {
    double line_mass;
    double capacity;
    double solidity;
    double yield_displacement;
    double drift;
};

inline constexpr Design designs[] = {
    {1950., 14., .56, .025, .038},
    {6500., 52., .72, .018, .032},
    {1570., 11., .49, .026, .036},
    {4140., 32., .68, .012, .016},
    {6880., 58., .79, .020, .035},
};

struct Motion {
    double displacement = 0.;
    double velocity = 0.;
    double plastic = 0.;
    double previous_load = 0.;
};

inline Motion motion[site_count];
inline constexpr double sample_dt = .25;
inline constexpr int substeps = 30;
inline constexpr double storey = 3.;
inline constexpr double rho = 1100.;
inline constexpr double gravity = 9.81;
inline constexpr double drag_coefficient = 2.;
inline constexpr double damping = .05;

template<class Read>
inline double interpolate(Read read, double x, double y) {
    const int ix = static_cast<int>(std::floor(x));
    const int iy = static_cast<int>(std::floor(y));
    const double fx = x - ix, fy = y - iy;
    return (read(ix, iy) * (1 - fx) + read(ix + 1, iy) * fx) * (1 - fy)
         + (read(ix, iy + 1) * (1 - fx) + read(ix + 1, iy + 1) * fx) * fy;
}

inline double depth(double col, double z) {
    const double row = std::clamp((z + 108.) * 2, 0., H - 1.00001);
    return .001 * interpolate([](int ix, int iy) {
        return std::round(q[iy * W + ix].h * 1000.);
    }, 2 * col, row);
}

inline double velocity_z(double x, double col, double z, double h) {
    if (h < .018 || z < -8 || z > 120 || std::abs(x) > 128) return 0.;
    const double row = std::clamp(z + 8., 0., 127.99999);
    return .01 * interpolate([](int ix, int iy) {
        const State& cell = q[(2 * iy + 200) * W + 2 * ix];
        const double scale = cell.h > .018 ? 100 / cell.h : 0.;
        return std::round(cell.y * scale);
    }, col, row);
}

inline double pressure(double h) {
    const double wet = std::min(h, storey);
    return rho * gravity * wet * (h - .5 * wet);
}

inline double line_load(int id, const Design& design) {
    const double site_x = (id - 12) * 10.2 + std::sin(id * 4.77) * .34;
    const double site_z = -8 - (.5 + std::sin(id * 8.13)) * .22;
    constexpr int strips = 9;
    double head = 0., drag = 0.;
    for (int strip = 0; strip < strips; ++strip) {
        const double x = site_x + 8.2 * ((strip + .5) / strips - .5);
        const double col = std::clamp(x + 128., 0., 255.99999);
        const double front = depth(col, site_z + .85);
        const double rear = depth(col, site_z - 8.1);
        const double approach_z = site_z + 2.25;
        const double h = depth(col, approach_z);
        const double vz = velocity_z(x, col, approach_z, h);
        head += pressure(front) - pressure(rear);
        drag -= .5 * rho * drag_coefficient * std::min(storey, h) * vz * std::abs(vz);
    }
    return (design.solidity / strips) * (std::abs(drag) > std::abs(head) ? drag : head);
}

} // namespace detail

inline void advance(int frame, double factor) {
    constexpr double integration_dt = detail::sample_dt / detail::substeps;
    for (int id = 0; id < site_count; ++id) {
        auto& state = detail::motion[id];
        if (frame == 0) {
            state = {};
            onset[id] = -1.;
        }
        if (onset[id] >= 0.) continue;

        const auto& design = detail::designs[detail::variants[id]];
        const double load = detail::line_load(id, design);
        if (frame > 0) {
            const double mass = design.line_mass;
            const double yield_force = design.capacity * 1000 * factor;
            const double stiffness = design.capacity * 1000 / design.yield_displacement;
            const double damping_force = 2 * detail::damping * std::sqrt(mass * stiffness);
            const double limit = yield_force / stiffness;
            for (int substep = 0; substep < detail::substeps; ++substep) {
                const double force = state.previous_load
                    + (load - state.previous_load) * (substep + .5) / detail::substeps;
                const double restoring = stiffness * (state.displacement - state.plastic);
                state.velocity += integration_dt * (force - restoring - damping_force * state.velocity) / mass;
                state.displacement += integration_dt * state.velocity;
                const double trial = state.displacement - state.plastic;
                if (std::abs(trial) > limit) {
                    state.plastic = state.displacement - (trial < 0. ? -1. : 1.) * limit;
                }
                if (std::abs(state.plastic) >= detail::storey * design.drift) {
                    onset[id] = (frame - 1) * detail::sample_dt + integration_dt * (substep + 1);
                    break;
                }
            }
        }
        state.previous_load = load;
    }
}

} // namespace failure
