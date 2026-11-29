# -*- coding: utf-8 -*-
"""采集适配器注册表。"""

from . import azure_rss, gcloud, slack, statuspage

ADAPTERS = {
    "statuspage": statuspage.collect,
    "slack": slack.collect,
    "azure_rss": azure_rss.collect,
    "gcloud": gcloud.collect,
}


class UnavailableAdapter(Exception):
    """来源没有公开数据接口。"""


def get(adapter):
    fn = ADAPTERS.get(adapter)
    if fn is None:
        raise UnavailableAdapter("未实现的适配器: %s" % adapter)
    return fn