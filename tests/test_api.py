from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    response = client.get("/api/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["generators"] > 150


def test_catalog():
    response = client.get("/api/generators")
    assert response.status_code == 200
    body = response.json()
    assert body["count"] > 150
    assert len(body["groups"]) >= 5
    names = {g["name"] for group in body["groups"] for g in group["generators"]}
    assert "ClosedBox" in names
    assert "FlexBox" in names


def test_schema():
    response = client.get("/api/generators/ClosedBox")
    assert response.status_code == 200
    schema = response.json()
    assert schema["name"] == "ClosedBox"
    assert schema["group_title"] == "Boxes"
    assert schema["defaults"]["thickness"] == 3.0
    fields = {f["key"]: f for group in schema["groups"] for f in group["fields"]}
    assert {"x", "y", "h", "burn"} <= set(fields)
    assert fields["x"]["type"] == "float"
    assert fields["outside"]["type"] == "bool"
    assert fields["FingerJoint_style"]["type"] == "select"
    assert schema["preview3d"] is True


def test_3d_capability():
    closed = client.get("/api/generators/ClosedBox").json()
    gears = client.get("/api/generators/Gears").json()
    assert closed["preview3d"] is True
    assert gears["preview3d"] is False


def test_vendored_3d_viewer():
    response = client.get("/static/3dviz/index.html")
    assert response.status_code == 200
    assert "Boxes.py 3D" in response.text
    assert "three.min.js" in response.text
    assert "script-src 'self' 'unsafe-inline'" in response.headers[
        "content-security-policy"
    ]
    for asset in ("three.min.js", "OrbitControls.js", "SVGLoader.js"):
        assert client.get(f"/static/3dviz/{asset}").status_code == 200


def test_editor_csp_stays_strict():
    response = client.get("/")
    csp = response.headers["content-security-policy"]
    assert "script-src 'self';" in csp
    assert "unsafe-inline" in csp
    assert "script-src 'self' 'unsafe-inline'" not in csp


def test_unknown_generator():
    response = client.get("/api/generators/DoesNotExist")
    assert response.status_code == 404


def test_render_svg():
    response = client.post(
        "/api/render",
        json={
            "generator": "ClosedBox",
            "params": {"x": 100, "y": 80, "h": 50, "thickness": 3, "burn": 0.1},
        },
    )
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("image/svg+xml")
    assert response.content.startswith(b"<?xml")
    assert b"<svg" in response.content[:200]
    assert response.headers["x-boxes-generator"] == "ClosedBox"


def test_render_is_cached():
    payload = {
        "generator": "ClosedBox",
        "params": {"x": 120, "y": 90, "h": 60, "thickness": 3},
    }
    first = client.post("/api/render", json=payload)
    second = client.post("/api/render", json=payload)
    assert first.status_code == second.status_code == 200
    assert first.content == second.content
    assert second.headers["x-boxes-cache"] == "hit"


def test_render_download_header():
    response = client.post(
        "/api/render",
        json={"generator": "ClosedBox", "params": {"x": 80}, "download": True},
    )
    assert response.status_code == 200
    disposition = response.headers["content-disposition"]
    assert disposition == 'attachment; filename="ClosedBox.svg"'


def test_bad_parameter_value():
    response = client.post(
        "/api/render",
        json={"generator": "ClosedBox", "params": {"x": "not-a-number"}},
    )
    assert response.status_code == 400
    assert "invalid float" in response.json()["error"]


def test_unknown_parameter():
    response = client.post(
        "/api/render",
        json={"generator": "ClosedBox", "params": {"nope": 1}},
    )
    assert response.status_code == 400
    assert "Unknown setting" in response.json()["error"]


def test_bad_format():
    response = client.post(
        "/api/render",
        json={"generator": "ClosedBox", "params": {}, "format": "exe"},
    )
    assert response.status_code == 400
    assert "Unsupported format" in response.json()["error"]
