FROM gcr.io/distroless/static-debian12:nonroot
ARG TARGETPLATFORM
COPY $TARGETPLATFORM/marksdrive /usr/bin/marksdrive
EXPOSE 8080
ENTRYPOINT ["/usr/bin/marksdrive"]
CMD ["serve"]
