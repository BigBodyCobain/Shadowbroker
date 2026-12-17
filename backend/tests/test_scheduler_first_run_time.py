"""First-run times of scheduled jobs must not depend on the machine's time zone.

The scheduler runs on the local zone. A naive ``datetime.utcnow()`` first-run
time is then read as local time, so west of UTC (for example in Denver) the
first camera ingest landed about seven hours late.
"""

import re
import time
from datetime import datetime, timedelta
from pathlib import Path

from apscheduler.schedulers.background import BackgroundScheduler

from services import data_fetcher


def _first_run_delay_s(first_run: datetime, zone: str) -> float:
    scheduler = BackgroundScheduler(daemon=True, timezone=zone)
    scheduler.start(paused=True)
    try:
        job = scheduler.add_job(lambda: None, "interval", minutes=10, next_run_time=first_run)
        return job.next_run_time.timestamp() - time.time()
    finally:
        scheduler.shutdown(wait=False)


def test_first_run_lands_after_the_delay_in_any_time_zone():
    for zone in ("America/Denver", "UTC", "Asia/Tokyo"):
        delay = _first_run_delay_s(data_fetcher._now_utc() + timedelta(seconds=180), zone)
        assert 170 <= delay <= 190, (zone, delay)


def test_naive_utc_first_run_is_hours_off_west_of_utc():
    # The old pattern, kept here to show what the fix guards against.
    delay = _first_run_delay_s(datetime.utcnow() + timedelta(seconds=180), "America/Denver")
    assert delay > 5 * 3600


def test_scheduler_setup_uses_no_naive_first_run_times():
    source = Path(data_fetcher.__file__).read_text(encoding="utf-8")
    assert not re.search(r"next_run_time\s*=\s*datetime\.utcnow\(\)", source)
    assert "_pm_first_run = datetime.utcnow()" not in source
