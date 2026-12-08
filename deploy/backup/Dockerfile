# Dịch vụ sao lưu: mysqldump / mysqlbinlog cùng bản MySQL 8.4, rclone (Google Drive, MinIO), openssl (AES-256).
# Image mysql:8.4 chỉ có bản minimal (thiếu mysqlbinlog) nên cài client đầy đủ từ repo MySQL trên Oracle Linux 9.
FROM mysql:8.4 AS mysqlkey
FROM rclone/rclone:1.68 AS rclone

FROM oraclelinux:9-slim
COPY --from=mysqlkey /etc/pki/rpm-gpg/RPM-GPG-KEY-mysql /etc/pki/rpm-gpg/RPM-GPG-KEY-mysql
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone
RUN printf '[mysql-8.4]\nname=MySQL 8.4\nbaseurl=https://repo.mysql.com/yum/mysql-8.4-community/el/9/$basearch/\ngpgcheck=1\ngpgkey=file:///etc/pki/rpm-gpg/RPM-GPG-KEY-mysql\nmodule_hotfixes=true\n' > /etc/yum.repos.d/mysql.repo \
 && microdnf install -y --setopt=install_weak_deps=0 mysql-community-client gzip openssl findutils \
 && microdnf clean all
COPY --chmod=755 backup.sh restore.sh /usr/local/bin/
ENTRYPOINT ["/usr/local/bin/backup.sh"]
