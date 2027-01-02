from services.fetchers import ground_elevation as ge


def setup_function():
    ge.load_airport_elevations(
        [
            (39.8617, -104.6731, 5434),  # a high airport (~1,656 m)
            (40.6413, -73.7781, 13),  # near sea level
            (64.1, -21.9, 1200),  # far north, wide longitude cells
            ("bad", 0, 100),
        ]
    )


def test_low_aircraft_near_a_high_airport_gets_its_elevation():
    assert abs(ge.ground_for(39.87, -104.70, 1593.0) - 1656) <= 3


def test_far_high_or_sea_level_aircraft_get_none():
    assert ge.ground_for(39.86, -104.67, 9000.0) == 0  # cruising overhead
    assert ge.ground_for(41.5, -104.67, 1500.0) == 0  # ~98 nm away
    assert ge.ground_for(39.86, -104.67, 7700.0) == 0  # 6 km above the field
    assert ge.ground_for(40.64, -73.78, 0.0) <= 4  # a sea-level airport
    assert ge.ground_for(39.87, -104.70, None) == 0


def test_high_latitude_lookup_spans_wide_cells():
    # 24 nm off a 366 m airport, with nothing else near: most of its elevation.
    assert 0.6 * 366 < ge.ground_for(64.1, -21.0, 500.0) < 366


def test_empty_index_gives_zero():
    ge.load_airport_elevations([])
    assert ge.ground_elevation_m(39.86, -104.67) == 0.0


def test_taper_never_jumps_and_drawn_height_keeps_rising():
    # Climbing over the field: drawn height (alt - gnd) rises steadily, no step anywhere.
    drawn = [a - ge.ground_for(39.86, -104.67, a) for a in range(1600, 9000, 50)]
    steps = [b - a for a, b in zip(drawn, drawn[1:])]
    assert all(0 < s <= 50 * (1 + 1656 / 3000) + 1 for s in steps)
    # Flying away at 3 km: the correction fades out over 25-40 nm, no step.
    gnds = [ge.ground_for(39.86 + d / 60.0, -104.67, 3000.0) for d in [x / 4 for x in range(0, 200)]]
    assert max(abs(b - a) for a, b in zip(gnds, gnds[1:])) < 40
    assert gnds[0] > 1600 and gnds[-1] == 0


def test_a_low_airport_next_door_outweighs_a_high_one_farther_off():
    ge.load_airport_elevations(
        [
            (34.20, -118.36, 778),  # a low airport (237 m)
            (34.63, -118.08, 2543),  # a high one 28 nm away (775 m)
        ]
    )
    # A helicopter at 274 m, 3 nm from the low airport: drawn well above the streets.
    gnd = ge.ground_for(34.15, -118.36, 274.0, 67)
    assert 200 <= gnd <= 214
    # Without the low airport, the high one alone would have put it underground.
    ge.load_airport_elevations([(34.63, -118.08, 2543)])
    assert ge.ground_for(34.15, -118.36, 274.0) > 274


def test_a_moving_aircraft_away_from_airports_is_never_put_on_the_ground():
    ge.load_airport_elevations([(39.8617, -104.6731, 5434)])
    # 10 nm out, reported below the field (pressure error) while flying at 140 kt: kept 60 m up.
    assert ge.ground_for(40.03, -104.67, 1600.0, 140) == 1540
    # Stopped there, it may sit on the ground.
    assert ge.ground_for(40.03, -104.67, 1600.0, 0) > 1600 - 60
    # On the field itself a landing roll still meets the runway.
    assert ge.ground_for(39.8617, -104.6731, 1656.0, 120) >= 1650
