import assert from "node:assert/strict";
import { before, test } from "node:test";
import { GraphBuilder } from "../core/graphBuilder";
import { sourceFrom } from "../core/source";
import { allAnalyzers } from "./analyzers";

let http: (files: Record<string, string>) => string[];
before(async () => {
  const builder = new GraphBuilder(await allAnalyzers());
  http = (files) => [...builder.build(sourceFrom(files)).uses.values()].filter((u) => u.kind === "http").map((u) => `${u.from} ${u.to}`).sort();
});
const requests = (...calls: string[]) => ({ "web.ts": calls.map((c, i) => `function r${i}() { ${c}; }`).join("\n") });
const get = (path: string) => `fetch(\`${path}\`)`;
const send = (method: string, path: string) => `fetch(\`${path}\`, { method: "${method}" })`;

test("FastAPI prefixes are joined across files, nesting and re-exports", () => {
  const app = {
    "app/__init__.py": "", "app/routers/__init__.py": "from .items import router as items_router",
    "app/main.py": 'from fastapi import FastAPI\nfrom app.api import api\nAPI = "/api"\ndef create():\n  app = FastAPI()\n  app.include_router(api, prefix=API + "/v1")\n  return app',
    "app/api.py": 'from fastapi import APIRouter\nfrom app.routers import users, items_router\napi = APIRouter()\napi.include_router(users.router, prefix="/users")\napi.include_router(items_router)',
    "app/routers/users.py": 'from fastapi import APIRouter\nrouter = APIRouter()\n@router.get("")\ndef all(): ...\n@router.get("/{user_id}")\ndef one(user_id): ...\n@router.delete("/{user_id:int}/posts/{p}")\ndef drop(): ...',
    "app/routers/items.py": 'from fastapi import APIRouter\nrouter = APIRouter(prefix="/items")\n@router.post("/")\nasync def add(): ...',
  };
  assert.deepEqual(http({ ...app, ...requests(
    get("/api/v1/users"), get("/api/v1/users/${id}?full=1"), send("DELETE", "/api/v1/users/${a}/posts/${b}"), send("POST", "/api/v1/items/"),
    get("/users"), get("/items"), get("/api/v1/users/x-${id}"), send("PUT", "/api/v1/users/${id}"),
  ) }), [
    "web.ts#r0 app/routers/users.py#all", "web.ts#r1 app/routers/users.py#one",
    "web.ts#r2 app/routers/users.py#drop", "web.ts#r3 app/routers/items.py#add",
  ]);
});

test("a prefix that is not in the code leaves the route out", () => {
  const router = 'from fastapi import APIRouter, FastAPI\nfrom conf import settings\n';
  const route = '@r.get("/a")\ndef a(): ...\n';
  assert.deepEqual(http({ "s.py": `${router}r = APIRouter(prefix=settings.API)\n${route}`, ...requests(get("/a")) }), []);
  assert.deepEqual(http({ "s.py": `${router}app = FastAPI()\nr = APIRouter()\n${route}app.include_router(r, prefix=settings.API)`, ...requests(get("/a")) }), []);
  assert.deepEqual(http({ "s.py": `${router}app = FastAPI()\nr = APIRouter()\n${route}app.include_router(r)`, ...requests(get("/a")) }), ["web.ts#r0 s.py#a"]);
  assert.deepEqual(http({ "s.py": `${router}app = FastAPI()\nr = APIRouter()\n${route}app.include_router(r, prefix="/x")\napp.include_router(r, prefix="/y")`, ...requests(get("/x/a"), get("/y/a"), get("/a")) }),
    ["web.ts#r0 s.py#a", "web.ts#r1 s.py#a"]);
  assert.deepEqual(http({ "s.py": `${router}r = APIRouter()\nq = APIRouter()\n${route}q.include_router(r)\nr.include_router(q)`, ...requests(get("/a")) }), []);
});

test("Flask uses the prefix from registration instead of the blueprint's own", () => {
  const bp = 'from flask import Blueprint\nbp = Blueprint("a", __name__, url_prefix="/own")\n@bp.route("/<int:id>", methods=["GET", "PUT"])\ndef a(id): ...';
  const main = (extra: string) => `from flask import Flask\nimport a\napp = Flask(__name__)\napp.register_blueprint(a.bp${extra})`;
  const calls = requests(send("PUT", "/own/${i}"), send("PUT", "/new/${i}"));
  assert.deepEqual(http({ "a.py": bp, "main.py": main(""), ...calls }), ["web.ts#r0 a.py#a"]);
  assert.deepEqual(http({ "a.py": bp, "main.py": main(', url_prefix="/new"'), ...calls }), ["web.ts#r1 a.py#a"]);
});

test("Django URLs lead to views through include, class views, decorators and viewsets", () => {
  const site = {
    "backend/config/__init__.py": "",
    "backend/config/settings.py": 'ROOT_URLCONF = "config.urls"',
    "backend/config/urls.py": 'from django.contrib import admin\nfrom django.urls import include, path\nurlpatterns = [\n  path("admin/", admin.site.urls),\n  path("api/", include("shop.urls")),\n  path("in/", include([path("line/", include(("shop.more", "more")))])),\n]',
    "backend/shop/__init__.py": "",
    "backend/shop/urls.py": 'from django.urls import include, path, re_path\nfrom rest_framework.routers import DefaultRouter\nfrom . import views\nfrom .views import Orders\nrouter = DefaultRouter()\nrouter.register(r"carts", views.CartViewSet)\nurlpatterns = [\n  path("orders/", Orders.as_view(), name="orders"),\n  path("orders/<int:pk>/", views.order),\n  re_path(r"^old/(?P<year>[0-9]{4})/$", views.old),\n  re_path(r"^any.*$", views.old),\n]\nurlpatterns += [path("", include(router.urls)), path("list/", views.Listing.as_view())]',
    "backend/shop/more.py": 'from django.urls import path\nfrom shop import views\nurlpatterns = [path("x", views.login_required(views.order))]',
    "backend/shop/views.py": 'from django.views import View\nfrom rest_framework import generics, viewsets\nfrom rest_framework.decorators import api_view\nclass Orders(View):\n  def get(self, request): ...\n  def post(self, request): ...\n@api_view(["GET", "PUT"])\ndef order(request, pk): ...\ndef old(request, year): ...\nclass Listing(generics.ListAPIView):\n  def post(self, request): ...\nclass CartViewSet(viewsets.ModelViewSet): ...',
  };
  const v = "backend/shop/views.py#";
  assert.deepEqual(http({ ...site, ...requests(
    get("/api/orders/"), send("POST", "/api/orders"), send("DELETE", "/api/orders/"),
    send("PUT", "/api/orders/${id}/"), send("DELETE", "/api/orders/${id}/"),
    get("/api/old/${y}/"), get("/api/any"), send("PATCH", "/api/carts/${id}/"),
  ) }), [
    `web.ts#r0 ${v}Orders.get`, `web.ts#r1 ${v}Orders.post`, `web.ts#r3 ${v}order`, `web.ts#r5 ${v}old`, `web.ts#r7 ${v}CartViewSet`,
  ]);
  assert.deepEqual(http({ ...site, ...requests(get("/api/list/"), send("POST", "/api/list/"), get("/in/line/x"), get("/admin/"), get("/orders/")) }), [
    `web.ts#r0 ${v}Listing`, `web.ts#r1 ${v}Listing.post`, `web.ts#r2 ${v}order`, "web.ts#r3 backend/config/urls.py",
  ]);
});

test("a list or a path() that is not Django's is not a URL list", () => {
  assert.deepEqual(http({ "a.py": 'from os import path\nx = [path("a/", 1)]\nurlpatterns = [path("a/", 1)]', ...requests(get("/a")) }), []);
});

test("parameters match between Python clients, TypeScript servers and templates", () => {
  assert.deepEqual(http({
    "s.ts": 'app.get("/u/:id", h); app.get("/v", h);',
    "c.py": 'def a(): requests.get(f"/u/{x}")\ndef b(): requests.get(f"/u/{x}{y}")\ndef c(): requests.get(f"/v{q}")',
  }), ["c.py#a s.ts"]);
});
