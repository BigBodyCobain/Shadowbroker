from services.periodic_trim import release_free_memory, trim_and_log


def test_release_free_memory_is_safe_to_call():
    release_free_memory()


def test_trim_and_log_reports_non_negative_release(caplog):
    with caplog.at_level("INFO", logger="services.periodic_trim"):
        released = trim_and_log()
    assert released >= 0
    assert any("heap_trim released_mb=" in record.message for record in caplog.records)
