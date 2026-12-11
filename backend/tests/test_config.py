from app.config import normalize_origin


def test_origin_is_normalized():
    assert normalize_origin("kopa-clink.netlify.app") == "https://kopa-clink.netlify.app"
    assert normalize_origin(" https://kopa-clink.netlify.app/ ") == "https://kopa-clink.netlify.app"
    assert normalize_origin("http://localhost:5173") == "http://localhost:5173"
