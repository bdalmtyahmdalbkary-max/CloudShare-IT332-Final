"""File information card + optional notes: persistence, validation, rendering.

The notes are stored as a companion JSON object beside the uploaded file, so the
stored payload must stay byte-for-byte identical and the notes must survive a
page reload (they are read back from the bucket listing).
"""

import io
import json
from unittest.mock import MagicMock

import pytest

from app.services.s3_service import S3Service
from app.utils.validators import CODE_NOTES_TOO_LONG, MAX_NOTES_LENGTH, ValidationError, sanitize_notes
from tests.conftest import JPG_BYTES, PDF_BYTES, PNG_BYTES, make_config


def _post(client, name, content, **fields):
    data = {"file": (io.BytesIO(content), name)}
    data.update(fields)
    return client.post("/upload", data=data, content_type="multipart/form-data")


def test_upload_accepts_notes_and_returns_them(client, s3_stub):
    response = _post(client, "report.pdf", PDF_BYTES, notes="تقرير نهائي — الفصل الأول")
    assert response.status_code == 200, response.get_json()

    body = response.get_json()
    assert body["notes"] == "تقرير نهائي — الفصل الأول"
    assert body["metadata_saved"] is True
    assert body["metadata_key"].endswith(".json")
    assert s3_stub.save_metadata.called
    saved_key, saved_record = s3_stub.save_metadata.call_args[0]
    assert saved_key == body["object_key"]
    assert saved_record["notes"] == "تقرير نهائي — الفصل الأول"
    assert saved_record["display_name"] == "report.pdf"
    assert saved_record["extension"] == ".pdf"


def test_upload_without_notes_stores_an_empty_string(client, s3_stub):
    response = _post(client, "photo.png", PNG_BYTES)
    assert response.status_code == 200
    body = response.get_json()
    assert body["notes"] == ""
    assert s3_stub.save_metadata.call_args[0][1]["notes"] == ""


def test_notes_do_not_alter_the_uploaded_bytes(client, s3_stub):
    """The notes are metadata: the stored object content must stay identical."""
    response = _post(client, "photo.png", PNG_BYTES, notes="وصف الصورة")
    assert response.status_code == 200
    body = response.get_json()
    assert body["size_bytes"] == len(PNG_BYTES)
    assert body["etag"] == "stub-etag"
    upload = s3_stub.upload.call_args
    assert upload[0][2] == "image/png"


def test_image_dimensions_are_accepted_and_echoed(client):
    dims = json.dumps({"width": 1920, "height": 1080})
    response = _post(client, "photo.jpg", JPG_BYTES, image_dimensions=dims)
    assert response.status_code == 200
    body = response.get_json()
    assert body["image_dimensions"] == {"width": 1920, "height": 1080}


@pytest.mark.parametrize(
    "raw",
    [
        "not-json",
        json.dumps({"width": 0, "height": 100}),
        json.dumps({"width": "wide", "height": 10}),
        json.dumps({"width": 10}),
        json.dumps([1920, 1080]),
    ],
)
def test_invalid_dimensions_are_ignored_not_rejected(client, raw):
    response = _post(client, "photo.png", PNG_BYTES, image_dimensions=raw)
    assert response.status_code == 200
    assert response.get_json()["image_dimensions"] is None


def test_selected_at_is_persisted_when_it_is_a_valid_iso_timestamp(client):
    stamp = "2026-12-29T10:15:30.000Z"
    response = _post(client, "photo.png", PNG_BYTES, selected_at=stamp)
    assert response.status_code == 200
    assert response.get_json()["selected_at"] == stamp


def test_malformed_selected_at_is_dropped(client):
    response = _post(client, "photo.png", PNG_BYTES, selected_at="<script>alert(1)</script>")
    assert response.status_code == 200
    assert response.get_json()["selected_at"] is None


def test_too_long_notes_are_rejected_with_a_clear_code(client):
    response = _post(client, "photo.png", PNG_BYTES, notes="x" * (MAX_NOTES_LENGTH + 1))
    assert response.status_code == 400
    body = response.get_json()
    assert body["code"] == CODE_NOTES_TOO_LONG
    assert body["error"] == "validation_failed"


def test_notes_at_the_limit_are_accepted(client):
    response = _post(client, "photo.png", PNG_BYTES, notes="x" * MAX_NOTES_LENGTH)
    assert response.status_code == 200


def test_sanitize_notes_drops_control_characters_and_keeps_newlines():
    cleaned = sanitize_notes("سطر أول\nسطر ثانٍ\x07\x00")
    assert cleaned == "سطر أول\nسطر ثانٍ"


def test_sanitize_notes_rejects_when_over_limit():
    with pytest.raises(ValidationError) as exc:
        sanitize_notes("y" * (MAX_NOTES_LENGTH + 5))
    assert exc.value.code == CODE_NOTES_TOO_LONG


def test_notes_and_name_survive_a_reload_through_the_listing(client, s3_stub, monkeypatch):
    """After the upload, the listing must read the saved record back from S3."""
    from app.routes import console as console_module

    response = _post(
        client,
        "صورة العائلة.png",
        PNG_BYTES,
        notes="صورة من الرحلة",
        image_dimensions=json.dumps({"width": 800, "height": 600}),
    )
    assert response.status_code == 200
    upload = response.get_json()
    key = upload["object_key"]

    # The console listing goes through S3Service.list_objects, which attaches the
    # companion record. Rebuild the stub's metadata lookup for that path.
    record = s3_stub.save_metadata.call_args[0][1]

    def list_objects(limit=25, prefix=None):
        return [
            {
                "key": key,
                "size_bytes": upload["size_bytes"],
                "etag": "stub-etag",
                "last_modified": upload["uploaded_at"],
                "download_url": "https://example.invalid/presigned",
                "display_name": record["display_name"],
                "notes": record["notes"],
                "node": record["node"],
                "image_dimensions": record["image_dimensions"],
            }
        ]

    s3_stub.list_objects.side_effect = list_objects
    s3_stub.prefix = "uploads/"
    s3_stub.endpoint_url = ""
    monkeypatch.setattr(console_module, "S3Service", lambda: s3_stub)
    monkeypatch.setattr(console_module, "_objects_cache", {"at": 0.0, "value": None, "error": None})

    listing = client.get("/api/objects").get_json()
    assert listing["count"] == 1
    entry = listing["objects"][0]
    assert entry["display_name"] == "صورة العائلة.png"
    assert entry["notes"] == "صورة من الرحلة"
    assert entry["image_dimensions"] == {"width": 800, "height": 600}


def test_upload_page_renders_the_information_card_and_notes_section(client):
    body = client.get("/upload").get_data(as_text=True)
    assert 'dir="rtl"' in body
    for marker in (
        'id="file-card"',
        'id="fc-name"',
        'id="fc-extension"',
        'id="fc-dims"',
        'id="fc-mime"',
        'id="fc-thumb"',
        "ملاحظات الملف",
        'id="file-notes"',
        'id="start-upload"',
        'id="clear-file"',
        'id="success-card"',
        "تم رفع الملف بنجاح",
        "Object Key",
        "AWS S3 Bucket",
        "التحقق من وجود الملف في S3",
    ):
        assert marker in body, marker


# -- companion metadata object in the S3 service ------------------------------


def _service_with_memory_client():
    store: dict[str, bytes] = {}

    client = MagicMock()

    def put_object(**kwargs):
        store[kwargs["Key"]] = kwargs["Body"]

    def get_object(**kwargs):
        if kwargs["Key"] not in store:
            raise RuntimeError("NoSuchKey")
        body = MagicMock()
        body.read.return_value = store[kwargs["Key"]]
        return {"Body": body}

    client.put_object.side_effect = put_object
    client.get_object.side_effect = get_object
    service = S3Service(make_config(), client=client)
    return service, store


def test_save_and_read_metadata_roundtrip():
    service, store = _service_with_memory_client()
    record = {"object_key": "uploads/a.pdf", "notes": "ملاحظة", "display_name": "a.pdf"}

    meta_key = service.save_metadata("uploads/a.pdf", record)

    assert meta_key == "uploads/meta/a.pdf.json"
    assert meta_key in store
    assert json.loads(store[meta_key].decode("utf-8"))["notes"] == "ملاحظة"
    assert service.read_metadata("uploads/a.pdf")["notes"] == "ملاحظة"


def test_missing_metadata_returns_none_without_raising():
    service, _ = _service_with_memory_client()
    assert service.read_metadata("uploads/nope.pdf") is None


def test_list_objects_hides_companion_records_and_attaches_notes():
    from datetime import datetime, timezone

    service, store = _service_with_memory_client()
    record = {
        "object_key": "uploads/new.png",
        "display_name": "صورة.png",
        "notes": "وصف",
        "node": "node1",
        "image_dimensions": {"width": 640, "height": 480},
    }
    service.save_metadata("uploads/new.png", record)
    now = datetime.now(timezone.utc)
    service._client.list_objects_v2.return_value = {
        "Contents": [
            {"Key": "uploads/new.png", "Size": 123, "ETag": '"a"', "LastModified": now},
            {"Key": "uploads/meta/new.png.json", "Size": 90, "ETag": '"b"', "LastModified": now},
        ]
    }

    objects = service.list_objects()

    assert [item["key"] for item in objects] == ["uploads/new.png"]
    assert objects[0]["notes"] == "وصف"
    assert objects[0]["display_name"] == "صورة.png"
    assert objects[0]["image_dimensions"] == {"width": 640, "height": 480}


def test_metadata_failure_does_not_break_the_upload(client, s3_stub):
    from app.services.s3_service import StorageUnavailable

    s3_stub.save_metadata.side_effect = StorageUnavailable("connectivity", "metadata write timed out")
    response = _post(client, "notes.md", b"hello", notes="ملاحظة")
    assert response.status_code == 200
    body = response.get_json()
    assert body["verified_in_s3"] is True
    assert body["metadata_saved"] is False
    assert body["metadata_key"] is None
    assert body["notes"] == "ملاحظة"
