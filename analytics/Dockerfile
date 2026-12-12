# Build: docker build -t bugsmith-analytics analytics
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src src
# Tests need PostgreSQL, so they run in CI, not while building the image
RUN mvn -q -B -DskipTests package

FROM eclipse-temurin:21-jre
RUN useradd --system --uid 10001 bugsmith
WORKDIR /app
COPY --from=build /src/target/bugsmith-analytics.jar app.jar
ENV SERVER_ADDRESS=0.0.0.0 BUGSMITH_RESULTS=/results BUGSMITH_LOG=/tmp/analytics.log
USER bugsmith
EXPOSE 4290
HEALTHCHECK --interval=15s --timeout=3s --start-period=40s CMD ["bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/4290"]
ENTRYPOINT ["java", "-XX:TieredStopAtLevel=1", "-XX:+UseSerialGC", "-XX:MaxRAMPercentage=75", "-jar", "/app/app.jar"]
