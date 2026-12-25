#pragma once

#include <array>
#include <cmath>
#include <stdexcept>
#include <string>
#include <vector>

// Include after the native solver's grid, state and original solid mask.
namespace passage {
namespace detail {

constexpr int shop_count = 25;
constexpr double width = 4.5;
constexpr int throat_cells = 9;
constexpr double ordinary_manning = .024;
constexpr double debris_manning = .10;
static_assert(throat_cells * dx == width, "Passage width requires the native 0.5 m grid");

struct Footprint {
    int left = W;
    int right = -1;
    int rear = H;
    int front = -1;
    std::vector<int> cells;
};

inline std::array<Footprint, shop_count> footprints;
inline std::array<int, W * H> potential_owner;
inline std::array<bool, shop_count> opened{};

[[noreturn]] inline void invalid(int id, const char* reason) {
    throw std::runtime_error("Passage " + std::to_string(id) + ": " + reason);
}

inline void add_cell(int id, int col, int row) {
    const int k = row * W + col;
    if (!solid[k] || potential_owner[k] != -1) invalid(id, "cell outside intact footprint");
    potential_owner[k] = id;
    footprints[id].cells.push_back(k);
}

inline void validate_connections(int id, const Footprint& footprint) {
    int sea_faces = 0;
    int land_faces = 0;
    for (const int k : footprint.cells) {
        for (const int j : {k - 1, k + 1, k - W, k + W}) {
            if (solid[j]) continue;
            if (j == k + W && k / W == footprint.front) {
                ++sea_faces;
            } else if (j == k - W && k / W == footprint.rear) {
                ++land_faces;
            } else {
                invalid(id, "unintended connection to exterior");
            }
        }
    }
    if (sea_faces != throat_cells || land_faces != throat_cells)
        invalid(id, "wrong number of faces outside the two throats");
}

} // namespace detail

inline void init() {
    using namespace detail;
    potential_owner.fill(-1);
    opened.fill(false);
    footprints = {};

    // Derive each rectangle from the solver's existing impermeable-cell mask.
    for (int k = 0; k < W * H; ++k) {
        if (!solid[k]) continue;
        const int col = k % W;
        const int row = k / W;
        const double x = col * dx - 128;
        const int id = int(std::round(x / 10.2)) + 12;
        if (id < 0 || id >= shop_count) invalid(id, "unknown original footprint");
        Footprint& f = footprints[id];
        if (col < f.left) f.left = col;
        if (col > f.right) f.right = col;
        if (row < f.rear) f.rear = row;
        if (row > f.front) f.front = row;
    }

    for (int id = 0; id < shop_count; ++id) {
        const Footprint& f = footprints[id];
        const double center_x = (id - 12) * 10.2 + std::sin(id * 4.77) * .34;
        const int center = int(std::round((center_x + 128) / dx));
        const int first = center - throat_cells / 2;
        const int last = center + throat_cells / 2;
        if (f.left < 1 || f.right >= W - 1 || f.rear < 1 || f.front >= H - 1 ||
            f.rear + 2 > f.front || first <= f.left + 1 || last >= f.right - 1)
            invalid(id, "footprint cannot contain a wider interior and two throats");

        for (int row = f.rear + 1; row < f.front; ++row)
            for (int col = f.left + 1; col < f.right; ++col)
                add_cell(id, col, row);
        for (int col = first; col <= last; ++col) {
            add_cell(id, col, f.rear);
            add_cell(id, col, f.front);
        }
        validate_connections(id, f);
    }
}

inline void open(int id) {
    using namespace detail;
    if (id < 0 || id >= shop_count) invalid(id, "unknown shop");
    if (opened[id]) return;
    const auto& cells = footprints[id].cells;
    if (cells.empty()) invalid(id, "geometry has not been initialized");
    for (const int k : cells)
        if (!solid[k] || q[k].h != 0 || q[k].x != 0 || q[k].y != 0)
            invalid(id, "opening requires quiescent dry solid cells");
    for (const int k : cells) solid[k] = false;
    opened[id] = true;
}

inline int owner(int k) {
    return detail::potential_owner[k];
}

inline bool debris(int k) {
    const int id = owner(k);
    return id >= 0 && detail::opened[id];
}

inline double manning(int k) {
    return debris(k) ? detail::debris_manning : detail::ordinary_manning;
}

} // namespace passage
