import { describe, expect, it } from "vitest";
import { analysisNoiseKind, isAnalysisTarget, isBuildManifest, isModelContextFile, type AnalysisNoiseKind } from "../lib/analysis-target";

/**
 * 跨技术栈的语料。左边是仓库里的路径，右边是它为什么不在分析目标里（null = 在分析目标里）。
 * 「在分析目标里」那一组和「噪声」那一组同样重要：规则认错一个产品文件，账本里就悄悄少一块，覆盖率上还看不出来。
 */
const IN_TARGET: string[] = [
  // TypeScript / JavaScript / 前端
  "lib/router/index.js",
  "apps/web/app/page.tsx",
  "web/app/lib/auth.tsx",
  "components/Button.tsx",
  "src/views/Home.vue",
  "src/app.config.ts",
  "templates/index.html",
  // styles/main.css 和 src/locales/en.json 曾在这里：2026-12-01 起它们是噪声（见下面「stylesheets and UI copy tables」那一组）。
  "api/routes.yaml",
  // Python / Django / Flask
  "src/flask/app.py",
  "app/models.py",
  "app/views/order_views.py",
  "config/settings/production.py",
  // Go
  "cmd/server/main.go",
  "internal/service/user.go",
  "pkg/cache/redis.go",
  "server/config/database.yml",
  // Java / Kotlin / Gradle
  "src/main/java/com/acme/order/OrderService.java",
  "src/main/java/com/acme/OpenApiSpec.java",
  "src/main/java/com/acme/QuerySpec.java",
  "app/src/main/java/com/acme/MainActivity.kt",
  "shared/src/commonMain/kotlin/com/acme/Recorder.kt",
  "androidApp/src/main/kotlin/com/acme/Recorder.kt",
  // Swift / Objective-C / C / C++
  "iosApp/App/StoreKitBridge.swift",
  "iosApp/AppDelegate.m",
  "iosApp/App/Info.plist",
  "Sources/LayoutSpec.swift",
  "Sources/FontSpec.swift",
  "app/src/main/cpp/native-lib.cpp",
  "include/parser.h",
  "androidApp/src/main/jni/opus_jni.c",
  "androidApp/src/main/jni/whisper.cpp",
  // Rust / Ruby / PHP / C# / Dart / Elixir / Erlang
  "server/src/main.rs",
  "lib/models/order.rb",
  "app/Http/Controllers/UserController.php",
  "src/Api/Program.cs",
  "lib/features/login/login.dart",
  "lib/user/user.ex",
  "src/handlers/thing.erl",
  // 名字里有 test / spec / design / eval，但是产品代码
  "lib/ab-test/assignment.go",
  "pkg/abtest/variant.go",
  "pkg/split-test/x.go",
  "src/ABTest/variant.ts",
  "src/latest.ts",
  "latest.js",
  "contest/handler.ts",
  "digest.ts",
  "request.ts",
  "lib/migration-planner.ts",
  // 名字以 release 开头的产品代码：release 只在 shell 脚本上算构建脚本
  "lib/release-change-projection.ts",
  "src/release_channel.rb",
  "lib/release_channel.ts",
  // 规格模块不是测试
  "superset/db_engine_specs/databricks.py",
  "src/api_specs/handler.go",
  "lib/specifications/OrderSpec.ts",
  // 名字里有 test，但是产品里的「测试」：图形学的命中测试、密码学的素性测试、硬件的自检
  "components/edit/surfaces/slide/element-hit-test.ts",
  "src/collision-test.ts",
  "lib/primality_test.ts",
  "lib/self_test.ts",
  "lib/foo_test.ts",
  "utils/spec.py",
  "src/test.py",
  "app/spec.ts",
  "src/foo_test.c",
  "src/design/tokens.ts",
  "apps/design-system/src/Button.tsx",
  "lib/evaluation/score.ts",
  "src/LeagueFixtures.swift",
  "app/contest/judge.ts",
  // 顶层才排除的那几类目录，嵌在产品代码里就不算：它们在下面这些位置上是产品的功能模块
  "app/deployments/page.tsx",
  "lib/deploy/service.ts",
  "app/infra/settings.tsx",
  "services/k8s/manager.ts",
  "lib/terraform/plan.go",
  "server/ops/health.py",
  "app/external/sync.ts",
  "lib/deps/graph.ts",
  "iosApp/Features/Pods/PodsListView.swift",
  "src/main/java/com/acme/ExternalApi.java",
  // 迁移脚本移出了分析目标，ORM 模型和 schema 定义还在（2026-11-25 的决定）
  "db/schema.prisma",
  "prisma/schema.prisma",
  // 规划器要用来认技术栈的清单
  "package.json",
  "apps/api/go.mod",
  "Cargo.toml",
  "pyproject.toml",
  "requirements.txt",
  "pom.xml",
  "build.gradle.kts",
  "App.sln",
  "App.csproj",
  "composer.json",
  "Gemfile",
  "mix.exs",
  "pubspec.yaml",
  "Package.swift",
  "gradle/libs.versions.toml",
  "androidApp/src/main/AndroidManifest.xml",
];

const NOISE: Array<[string, AnalysisNoiseKind]> = [
  // ── schema：迁移脚本 ──
  ["migrations/001_init.sql", "schema"],
  ["db/schema.sql", "schema"],
  ["alembic/versions/20240101_0001_users.py", "schema"],
  ["alembic/env.py", "schema"],
  ["db/migrate/20240101000000_create_users.rb", "schema"],
  ["prisma/migrations/20210101000000_init/migration.sql", "schema"],
  ["app/migrations/0001_initial.py", "schema"],
  ["src/Migrations/20240101000000_Init.cs", "schema"],
  ["superset/migrations/versions/abc123_create_x.py", "schema"],
  ["database/migrations/2024_01_01_000001_create_users_table.php", "schema"],
  // ── test：各种语言和框架的约定 ──
  ["test/app.route.js", "test"],
  ["packages/core/src/foo.test.ts", "test"],
  ["src/user.spec.ts", "test"],
  ["components/Button.stories.tsx", "test"],
  ["src/__tests__/a.ts", "test"],
  ["tests/foo.go", "test"],
  ["src/foo_test.go", "test"],
  ["internal/testdata/golden.json", "test"],
  ["pkg/integration-test/main.go", "test"],
  ["cmd/server-test/main_test.go", "test"],
  ["testsupport/x.go", "test"],
  ["tests/test_foo.py", "test"],
  ["app/tests.py", "test"],
  ["conftest.py", "test"],
  ["spec/models/user_spec.rb", "test"],
  ["spec/requests/users_spec.rb", "test"],
  ["src/foo_spec.rb", "test"],
  ["test/integration_test.rb", "test"],
  ["src/test/java/AcmeTest.java", "test"],
  ["src/androidTest/java/AcmeTest.java", "test"],
  ["src/androidInstrumentedTest/java/AcmeTest.java", "test"],
  ["src/commonTest/kotlin/FooTest.kt", "test"],
  ["src/androidUnitTest/kotlin/FooTest.kt", "test"],
  ["src/iosSimulatorArm64Test/kotlin/FooTest.kt", "test"],
  ["src/jvmTest/kotlin/FooTest.kt", "test"],
  ["src/testFixtures/kotlin/Foo.kt", "test"],
  ["iosApp/AppTests/AppTests.swift", "test"],
  ["iosApp/AppUITests/LoginUITests.swift", "test"],
  ["ios/Tests/StoreKit/StoreKitPurchaseTests.swift", "test"],
  ["FooTestCase.java", "test"],
  ["FooTestSuite.kt", "test"],
  ["OrderServiceIT.java", "test"],
  ["tests/FooTest.php", "test"],
  ["src/UnitTests/Foo.cs", "test"],
  ["src/Acme.Tests/OrderServiceTests.cs", "test"],
  ["Acme.UnitTests/Foo.cs", "test"],
  ["src/foo.e2e-spec.ts", "test"],
  ["setupTests.ts", "test"],
  ["e2e/login.spec.ts", "test"],
  ["e2e-tests/login.spec.ts", "test"],
  ["cypress/e2e/a.cy.ts", "test"],
  ["playwright/tests/a.spec.ts", "test"],
  ["src/__snapshots__/x.snap", "test"],
  ["tests/__snapshots__/x.ts.snap", "test"],
  ["__mocks__/x.ts", "test"],
  ["fixtures/users.json", "test"],
  ["test/__fixtures__/a.json", "test"],
  ["lib/foo_test.exs", "test"],
  ["test/test_helper.exs", "test"],
  ["test/foo_test.dart", "test"],
  ["integration_test/app_test.dart", "test"],
  ["tests/foo_test.c", "test"],
  ["test/foo_SUITE.erl", "test"],
  ["spec/foo_spec.cr", "test"],
  ["spec/foo_spec.lua", "test"],
  ["test/foo.bats", "test"],
  ["test/foo.feature", "test"],
  ["test/foo_test.nim", "test"],
  // ── doc：文档和纯文本数据 ──
  ["README.md", "doc"],
  ["AGENTS.md", "doc"],
  ["CHANGELOG.md", "doc"],
  ["CHANGELOG", "doc"],
  ["docs/guide/intro.md", "doc"],
  ["docs/api/openapi.yaml", "doc"],
  ["documentation/api/openapi.yaml", "doc"],
  ["LICENSE", "doc"],
  ["LICENSE.txt", "doc"],
  ["LICENCE.md", "doc"],
  ["COPYING", "doc"],
  ["NOTICE", "doc"],
  ["AUTHORS", "doc"],
  ["CODEOWNERS", "doc"],
  ["SECURITY.md", "doc"],
  ["CONTRIBUTING.md", "doc"],
  ["docs/README", "doc"],
  ["content/blog/post.mdx", "doc"],
  ["MANUAL.rst", "doc"],
  ["README.adoc", "doc"],
  ["notes.txt", "doc"],
  ["data/teleprompter/f99673dcd9954b13af866b7e2aebdb06.txt", "doc"],
  ["doc/intro.md", "doc"],
  ["changelog/2024.md", "doc"],
  // ── example / bench ──
  ["examples/auth/index.js", "example"],
  ["sample/x.py", "example"],
  ["samples/x.py", "example"],
  ["demos/basic/main.go", "example"],
  ["demo/x.ts", "example"],
  ["tutorial/step1.ts", "example"],
  ["cookbook/x.ts", "example"],
  ["designs/salesbuddy-faq/demo.js", "example"],
  ["evals/asr/cer.py", "example"],
  ["prototypes/x.swift", "example"],
  ["mockups/x.sketch", "example"],
  ["bench/compile.ts", "bench"],
  ["benchmarks/x.go", "bench"],
  ["perf/x.ts", "bench"],
  ["performance/x.rb", "bench"],
  // ── ci ──
  [".github/workflows/ci.yml", "ci"],
  [".gitlab-ci.yml", "ci"],
  ["Jenkinsfile", "ci"],
  [".travis.yml", "ci"],
  ["azure-pipelines.yml", "ci"],
  ["bitbucket-pipelines.yml", "ci"],
  ["appveyor.yml", "ci"],
  ["ci/run.sh", "ci"],
  [".circleci/config.yml", "ci"],
  [".buildkite/pipeline.yml", "ci"],
  [".drone.yml", "ci"],
  ["cloudbuild.yaml", "ci"],
  ["buildspec.yml", "ci"],
  [".pre-commit-config.yaml", "ci"],
  ["lefthook.yml", "ci"],
  // ── config：工具和框架的配置文件，以及点开头的环境文件 ──
  [".env.example", "config"],
  [".gitignore", "config"],
  [".python-version", "config"],
  ["vitest.config.ts", "config"],
  ["playwright.config.ts", "config"],
  ["jest.config.js", "config"],
  ["karma.conf.js", "config"],
  ["webpack.common.js", "config"],
  ["tsconfig.base.json", "config"],
  ["tsconfig.json", "config"],
  [".eslintrc.json", "config"],
  [".prettierrc", "config"],
  ["tailwind.config.js", "config"],
  ["postcss.config.js", "config"],
  ["rollup.config.mjs", "config"],
  ["vite.config.ts", "config"],
  ["babel.config.js", "config"],
  [".babelrc", "config"],
  ["metro.config.js", "config"],
  ["protractor.conf.js", "config"],
  ["cypress.config.ts", "config"],
  ["lint-staged.config.js", "config"],
  ["renovate.json", "config"],
  ["turbo.json", "config"],
  ["nx.json", "config"],
  ["lerna.json", "config"],
  [".editorconfig", "config"],
  [".browserslistrc", "config"],
  [".flake8", "config"],
  ["tox.ini", "config"],
  ["pytest.ini", "config"],
  ["next.config.js", "config"],
  ["nuxt.config.ts", "config"],
  ["svelte.config.js", "config"],
  ["angular.json", "config"],
  // ── build：构建系统文件和锁文件 ──
  ["package-lock.json", "build"],
  ["yarn.lock", "build"],
  ["pnpm-lock.yaml", "build"],
  ["go.sum", "build"],
  ["Cargo.lock", "build"],
  ["Gemfile.lock", "build"],
  ["poetry.lock", "build"],
  ["uv.lock", "build"],
  ["composer.lock", "build"],
  ["pubspec.lock", "build"],
  ["Podfile.lock", "build"],
  ["Package.resolved", "build"],
  ["app/project.pbxproj", "build"],
  ["App.xcodeproj/project.pbxproj", "build"],
  ["Config.xcconfig", "build"],
  ["App.xcscheme", "build"],
  ["App.entitlements", "build"],
  ["proguard-rules.pro", "build"],
  ["gradle.properties", "build"],
  ["gradlew", "build"],
  ["gradle/wrapper/gradle-wrapper.properties", "build"],
  ["Buck", "build"],
  ["BUILD", "build"],
  ["BUILD.bazel", "build"],
  ["WORKSPACE", "build"],
  ["MODULE.bazel", "build"],
  ["meson.build", "build"],
  ["SConstruct", "build"],
  ["configure.ac", "build"],
  ["Makefile.am", "build"],
  ["cmake/Compiler.cmake", "build"],
  ["CMakeCache.txt", "build"],
  ["CMakeLists.txt", "build"],
  ["Makefile", "build"],
  ["go.work", "build"],
  ["buildAndroidRelease.sh", "build"],
  ["scripts/release-android-cos.sh", "build"],
  ["build.py", "build"],
  ["compile-bundle.js", "build"],
  // ── deployment：容器、编排、部署脚本 ──
  ["Dockerfile", "deployment"],
  ["Dockerfile.prod", "deployment"],
  ["web.Dockerfile", "deployment"],
  ["docker-compose.yml", "deployment"],
  ["docker-compose.prod.yml", "deployment"],
  ["compose.yaml", "deployment"],
  ["Procfile", "deployment"],
  ["deploy.sh", "deployment"],
  ["k8s/deployment.yaml", "deployment"],
  ["kubernetes/base/app.yaml", "deployment"],
  ["helm/charts/app/values.yaml", "deployment"],
  ["infra/main.tf", "deployment"],
  ["terraform/variables.tf", "deployment"],
  ["kustomization.yaml", "deployment"],
  ["skaffold.yaml", "deployment"],
  ["Vagrantfile", "deployment"],
  ["ops/run.sh", "deployment"],
  ["ops/backup.py", "deployment"],
  ["deployment/manifests/app.yaml", "deployment"],
  ["charts/app/Chart.yaml", "deployment"],
  ["server.service", "deployment"],
  // ── generated：生成的代码、缩过的包、类型声明 ──
  ["api/user.pb.go", "generated"],
  ["api/user_pb2.py", "generated"],
  ["api/user_pb2_grpc.py", "generated"],
  ["__generated__/x.ts", "generated"],
  ["generated/x.cs", "generated"],
  ["lib/foo.g.dart", "generated"],
  ["lib/foo.freezed.dart", "generated"],
  ["lib/foo.mocks.dart", "generated"],
  ["Properties/Resources.Designer.cs", "generated"],
  ["Views/Main.g.cs", "generated"],
  ["api/schema.graphql.generated.ts", "generated"],
  ["api/client_generated.go", "generated"],
  ["wire_gen.go", "generated"],
  ["api/user_pb.ts", "generated"],
  ["jquery.min.js", "generated"],
  ["css/site.min.css", "generated"],
  ["types/index.d.ts", "types"],
  ["vite-env.d.ts", "types"],
  ["packages/client/ui-sidebar/src/css-modules.d.ts", "types"],
  // ── vendored：第三方代码的副本 ──
  ["vendor/github.com/x/y.go", "vendored"],
  ["src/vendor/x.go", "vendored"],
  ["third_party/libopus/src/opus.c", "vendored"],
  ["app/third_party/openssl/ssl.c", "vendored"],
  ["third-party/openssl/ssl.c", "vendored"],
  ["node_modules/x/index.js", "vendored"],
  ["_vendor/x.py", "vendored"],
  ["bower_components/jquery/…/jquery.js", "vendored"],
  ["Pods/Alamofire/…/Alamofire.swift", "vendored"],
  ["Carthage/Checkouts/…/x.swift", "vendored"],
  ["external/libs/x.c", "vendored"],
  ["extern/x.h", "vendored"],
  ["externals/x.py", "vendored"],
  ["deps/x.c", "vendored"],
  ["styles/main.css", "style"],
  ["src/locales/en.json", "copy"],
];

describe("what counts as an analysis target", () => {
  it("keeps product code of every stack in the target", () => {
    for (const path of IN_TARGET) expect(analysisNoiseKind(path), path).toBeNull();
    for (const path of IN_TARGET) expect(isAnalysisTarget(path), path).toBe(true);
  });

  it("keeps tests, docs, migrations, build, deployment, generated, type and vendored files out, and says why", () => {
    for (const [path, kind] of NOISE) expect(analysisNoiseKind(path), path).toBe(kind);
    for (const [path] of NOISE) expect(isAnalysisTarget(path), path).toBe(false);
  });

  it("is case-insensitive throughout", () => {
    expect(analysisNoiseKind("Src/Test/java/Foo.java")).toBe("test");
    expect(analysisNoiseKind("README.MD")).toBe("doc");
    expect(analysisNoiseKind("DockerFile")).toBe("deployment");
    expect(analysisNoiseKind("Third_Party/x.c")).toBe("vendored");
  });

  it("keeps stylesheets and UI copy tables out, and leaves ambiguous names alone", () => {
    // 2026-12-01：一次客户端增量分析里，75 个候选有 12 个的全部证据在 lib/ui-strings/*.ts 或 app/globals.css 里。
    for (const [path, kind] of [["app/globals.css", "style"], ["src/styles/theme.scss", "style"], ["lib/ui-strings/product.ts", "copy"], ["app/i18n/en.json", "copy"], ["web/locales/fr/messages.po", "copy"]] as const) {
      expect(analysisNoiseKind(path), path).toBe(kind);
      expect(isModelContextFile(path), path).toBe(false);
    }
    // 目录名有歧义的可能是产品自己的功能模块：翻译产品、站内信、动态路由段。
    for (const path of ["internal/translations/handler.go", "app/messages/page.tsx", "lib/styles.ts", "app/[locale]/page.tsx", "components/i18n.ts"]) {
      expect(analysisNoiseKind(path), path).toBeNull();
    }
  });

  it("does not treat a code file as a document because of its name alone", () => {
    // 旧规则把任何叫 security / support / authors / notice 的文件都当文档，lib/security.ts 这样的产品代码因此被漏掉。
    for (const path of ["lib/security.ts", "src/support.ts", "app/api/authors.ts", "lib/notice.ts", "governance.go", "History.ts"]) {
      expect(analysisNoiseKind(path), path).toBeNull();
    }
  });

  it("knows the manifests the planner needs to recognise a stack, and nothing else", () => {
    for (const path of ["package.json", "go.mod", "Cargo.toml", "pyproject.toml", "pom.xml", "build.gradle.kts", "AndroidManifest.xml", "App.csproj", "App.sln", "composer.json", "requirements.txt"]) {
      expect(isBuildManifest(path), path).toBe(true);
      expect(isAnalysisTarget(path), path).toBe(true);
    }
    for (const path of ["Makefile", "CMakeLists.txt", "package-lock.json", "Dockerfile", "requirements.lock"]) expect(isBuildManifest(path), path).toBe(false);
  });

  it("keeps manifests for the planner but out of the model's prompt, except the Android manifest", () => {
    expect(isModelContextFile("package.json")).toBe(false);
    expect(isModelContextFile("apps/api/go.mod")).toBe(false);
    expect(isModelContextFile("androidApp/src/main/AndroidManifest.xml")).toBe(true);
    expect(isModelContextFile("lib/router/index.js")).toBe(true);
    expect(isModelContextFile("tests/foo.go")).toBe(false);
  });
});
