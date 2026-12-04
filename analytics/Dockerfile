# Build: docker build -t bugsmith-analytics analytics
FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /src
COPY pom.xml .
RUN mvn -q -B dependency:go-offline
COPY src src
RUN mvn -q -B package

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /src/target/bugsmith-analytics-1.0.0.jar app.jar
ENV SERVER_ADDRESS=0.0.0.0 BUGSMITH_RESULTS=/results BUGSMITH_LOG=/tmp/analytics.log
EXPOSE 4290
ENTRYPOINT ["java", "-jar", "/app/app.jar"]
