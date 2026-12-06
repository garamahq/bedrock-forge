import { RequestMethod } from "@nestjs/common";
import { ApplicationConfig } from "@nestjs/core/application-config";
import { NestContainer } from "@nestjs/core/injector/container";
import { MiddlewareBuilder } from "@nestjs/core/middleware/builder";
import { RouteInfoPathExtractor } from "@nestjs/core/middleware/route-info-path-extractor";
import { RoutesMapper } from "@nestjs/core/middleware/routes-mapper";
import { mapToExcludeRoute } from "@nestjs/core/middleware/utils";
import { LegacyRouteConverter } from "@nestjs/core/router/legacy-route-converter";
import { ExpressAdapter } from "@nestjs/platform-express";
import { AppModule } from "./app.module";

describe("AppModule middleware routing (#144)", () => {
  it("configures middleware routes without triggering NestJS v11 LegacyRouteConverter warnings", () => {
    const appConfig = new ApplicationConfig();
    appConfig.setGlobalPrefix("api");
    appConfig.setGlobalPrefixOptions({
      exclude: mapToExcludeRoute([{ path: "health", method: RequestMethod.ALL }]),
    });

    const httpAdapter = new ExpressAdapter();
    const extractor = new RouteInfoPathExtractor(appConfig);
    const builder = new MiddlewareBuilder(
      new RoutesMapper(new NestContainer(), appConfig),
      httpAdapter,
      extractor,
    );

    const warnSpy = jest
      .spyOn(
        (
          LegacyRouteConverter as unknown as {
            logger: { warn: (...args: unknown[]) => void };
          }
        ).logger,
        "warn",
      )
      .mockImplementation(() => undefined);

    const errorSpy = jest
      .spyOn(
        (
          LegacyRouteConverter as unknown as {
            logger: { error: (...args: unknown[]) => void };
          }
        ).logger,
        "error",
      )
      .mockImplementation(() => undefined);

    try {
      AppModule.prototype.configure(builder);
      const configs = builder.build();
      expect(configs.length).toBeGreaterThanOrEqual(2);

      const extractedPaths: string[] = [];
      for (const cfg of configs) {
        for (const route of cfg.forRoutes) {
          const routeInfo =
            typeof route === "string"
              ? { path: route, method: RequestMethod.ALL }
              : "path" in route
                ? route
                : { path: "/", method: RequestMethod.ALL };
          for (const path of extractor.extractPathsFrom(routeInfo)) {
            const converted = LegacyRouteConverter.tryConvert(path);
            extractedPaths.push(converted);
          }
        }
      }

      mapToExcludeRoute([
        { path: "health", method: RequestMethod.GET },
        { path: "/health", method: RequestMethod.GET },
        { path: "api/health", method: RequestMethod.GET },
        { path: "/api/health", method: RequestMethod.GET },
        { path: "auth/login", method: RequestMethod.POST },
        { path: "/auth/login", method: RequestMethod.POST },
        { path: "api/auth/login", method: RequestMethod.POST },
        { path: "/api/auth/login", method: RequestMethod.POST },
        { path: "webhooks/deploy/:envId", method: RequestMethod.POST },
        { path: "/webhooks/deploy/:envId", method: RequestMethod.POST },
        { path: "api/webhooks/deploy/:envId", method: RequestMethod.POST },
        { path: "/api/webhooks/deploy/:envId", method: RequestMethod.POST },
      ]);

      expect(extractedPaths).toContain("/api/{*path}");
      expect(extractedPaths).toContain("/api$");
      expect(extractedPaths).toContain("/health");
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
