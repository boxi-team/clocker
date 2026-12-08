FROM gradle:9.9-jdk25 AS crawler-build
WORKDIR /crawler
COPY . .
RUN gradle build

FROM eclipse-temurin:25-jre
WORKDIR /crawler
COPY --from=crawler-build /crawler/build/libs/crawler.jar crawler.jar

ENTRYPOINT ["java", "-jar", "crawler.jar"]